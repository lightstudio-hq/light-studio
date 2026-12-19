import type {
  HeadingGroupId,
  HeadingPresetId,
  ScrollTransitionId,
  SiteButtonKitId,
  SiteFontPairId,
  SitePaletteId,
  SiteRadiusTierId,
  SiteScalePresetId,
  SiteTheme,
  SurfaceSeamId,
  SurfaceSpacingId,
  SurfaceToneId,
  SurfaceWidthId,
} from '@psb/core-schema';

import type { FamilyManifest } from './family.js';

export type ThemeCatalogLocale = 'zh-CN' | 'zh-TW' | 'en' | 'ja';

export type ThemeCatalogNames = Readonly<Record<ThemeCatalogLocale, string>>;

export interface SitePaletteSpec {
  readonly id: SitePaletteId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly bg: string;
  readonly bgAlt: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly accentInk: string;
  readonly line: string;
  readonly isLight: boolean;
}

export const SITE_PALETTES: readonly SitePaletteSpec[] = [
  {
    id: 'darkroom',
    name: '暗房炭黑',
    names: {
      'zh-CN': '暗房炭黑',
      'zh-TW': '暗房炭黑',
      en: 'Darkroom Charcoal',
      ja: '暗室チャコール',
    },
    bg: '#0b0c0e',
    bgAlt: '#14161a',
    ink: '#f0eee6',
    muted: '#9e9f95',
    accent: '#ddc28e',
    accentInk: '#12110e',
    line: 'rgba(240, 238, 230, 0.14)',
    isLight: false,
  },
  {
    id: 'cinema',
    name: '影院深灰',
    names: {
      'zh-CN': '影院深灰',
      'zh-TW': '影院深灰',
      en: 'Cinema Slate',
      ja: 'シネマスレート',
    },
    bg: '#141518',
    bgAlt: '#1d1f24',
    ink: '#eceae4',
    muted: '#a2a5ae',
    accent: '#d8c39e',
    accentInk: '#141518',
    line: 'rgba(236, 234, 228, 0.14)',
    isLight: false,
  },
  {
    id: 'paper',
    name: '柔光暖纸',
    names: {
      'zh-CN': '柔光暖纸',
      'zh-TW': '柔光暖紙',
      en: 'Warm Paper',
      ja: 'ウォームペーパー',
    },
    bg: '#F7F5F0',
    bgAlt: '#EFECE4',
    ink: '#1E1D1B',
    muted: '#645F55',
    accent: '#7C5F2F',
    accentInk: '#FAF8F4',
    line: 'rgba(30, 29, 27, 0.13)',
    isLight: true,
  },
  {
    id: 'pure',
    name: '美术馆纯白',
    names: {
      'zh-CN': '美术馆纯白',
      'zh-TW': '美術館純白',
      en: 'Gallery White',
      ja: 'ギャラリーホワイト',
    },
    bg: '#FAFAFA',
    bgAlt: '#F1F1EF',
    ink: '#171717',
    muted: '#5A5A5A',
    accent: '#2F5D50',
    accentInk: '#FAFAFA',
    line: 'rgba(23, 23, 23, 0.12)',
    isLight: true,
  },
];

export interface SiteFontPairSpec {
  readonly id: SiteFontPairId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly display: string;
  readonly body: string;
  readonly mono: string;
}

export const SITE_FONT_PAIRS: readonly SiteFontPairSpec[] = [
  {
    id: 'sans-modern',
    name: '现代无衬线',
    names: {
      'zh-CN': '现代无衬线',
      'zh-TW': '現代無襯線',
      en: 'Modern Sans',
      ja: 'モダンサンセリフ',
    },
    display: "'MiSans UI', 'MiSans', 'PingFang SC', 'Inter', system-ui, sans-serif",
    body: "'MiSans UI', 'MiSans', 'PingFang SC', 'Inter', system-ui, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  {
    id: 'serif-editorial',
    name: '衬线画册',
    names: {
      'zh-CN': '衬线画册',
      'zh-TW': '襯線畫冊',
      en: 'Editorial Serif',
      ja: 'エディトリアルセリフ',
    },
    display: "'Noto Serif SC', 'Source Han Serif SC', Georgia, serif",
    body: "'MiSans UI', 'PingFang SC', system-ui, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  },
  {
    id: 'mono-catalog',
    name: '编目档案混排',
    names: {
      'zh-CN': '编目档案混排',
      'zh-TW': '編目檔案混排',
      en: 'Catalog Mono',
      ja: 'カタログモノミックス',
    },
    display: "'Noto Serif SC', 'MiSans UI', Georgia, serif",
    body: "'MiSans UI', 'PingFang SC', system-ui, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Consolas, monospace",
  },
];

export interface SiteRadiusTierSpec {
  readonly id: SiteRadiusTierId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly card: string;
  readonly btn: string;
  readonly inner: string;
}

export const SITE_RADIUS_TIERS: readonly SiteRadiusTierSpec[] = [
  {
    id: 'sharp',
    name: '锐角 0px',
    names: { 'zh-CN': '锐角 0px', 'zh-TW': '銳角 0px', en: 'Sharp 0px', ja: 'シャープ 0px' },
    card: '0px',
    btn: '0px',
    inner: '0px',
  },
  {
    id: 'soft',
    name: '微弧 6px',
    names: { 'zh-CN': '微弧 6px', 'zh-TW': '微弧 6px', en: 'Soft 6px', ja: 'ソフト 6px' },
    card: '6px',
    btn: '4px',
    inner: '4px',
  },
  {
    id: 'round',
    name: '柔圆 12px',
    names: { 'zh-CN': '柔圆 12px', 'zh-TW': '柔圓 12px', en: 'Round 12px', ja: 'ラウンド 12px' },
    card: '12px',
    btn: '8px',
    inner: '8px',
  },
];

export interface SiteButtonKitSpec {
  readonly id: SiteButtonKitId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly preview: string;
  readonly group?: 'classic' | 'editorial' | 'craft' | 'soft-minimal';
}

export const SITE_BUTTON_KITS: readonly SiteButtonKitSpec[] = [
  // Existing 8 classic kits
  {
    id: 'minimal-rail',
    name: '极简底轨线',
    names: {
      'zh-CN': '极简底轨线',
      'zh-TW': '極簡底軌線',
      en: 'Minimal Rail',
      ja: 'ミニマルレール',
    },
    preview: 'underline',
    group: 'classic',
  },
  {
    id: 'serif-underline',
    name: '衬线画册下划线',
    names: {
      'zh-CN': '衬线画册下划线',
      'zh-TW': '襯線畫冊底線',
      en: 'Serif Underline',
      ja: 'セリフアンダーライン',
    },
    preview: 'serif',
    group: 'classic',
  },
  {
    id: 'editorial-pill',
    name: '柔雾胶囊',
    names: {
      'zh-CN': '柔雾胶囊',
      'zh-TW': '柔霧膠囊',
      en: 'Editorial Pill',
      ja: 'エディトリアルピル',
    },
    preview: 'pill',
    group: 'classic',
  },
  {
    id: 'orb-arrow',
    name: '圆环箭头徽章',
    names: {
      'zh-CN': '圆环箭头徽章',
      'zh-TW': '圓環箭頭徽章',
      en: 'Orb Arrow',
      ja: 'オーブアロー',
    },
    preview: 'orb',
    group: 'classic',
  },
  {
    id: 'curtain-fill',
    name: '建筑细线幕帘',
    names: {
      'zh-CN': '建筑细线幕帘',
      'zh-TW': '建築細線幕簾',
      en: 'Curtain Fill',
      ja: 'カーテンフィル',
    },
    preview: 'curtain',
    group: 'classic',
  },
  {
    id: 'gallery-tag',
    name: '展签左侧脊线',
    names: {
      'zh-CN': '展签左侧脊线',
      'zh-TW': '展籤左側脊線',
      en: 'Gallery Tag',
      ja: 'ギャラリータグ',
    },
    preview: 'spine',
    group: 'classic',
  },
  {
    id: 'monolith-slab',
    name: '实心块面压印',
    names: {
      'zh-CN': '实心块面压印',
      'zh-TW': '實心塊面壓印',
      en: 'Monolith Slab',
      ja: 'モノリススラブ',
    },
    preview: 'slab',
    group: 'classic',
  },
  {
    id: 'signal-dot-link',
    name: '圆点引导排印',
    names: {
      'zh-CN': '圆点引导排印',
      'zh-TW': '圓點引導排印',
      en: 'Signal Dot Link',
      ja: 'シグナルドット',
    },
    preview: 'dot',
    group: 'classic',
  },
  // 4388 Tier 1 (21)
  {
    id: 'liquid-glass',
    name: '磨砂液态玻璃',
    names: {
      'zh-CN': '磨砂液态玻璃',
      'zh-TW': '磨砂液態玻璃',
      en: 'Frosted Glass',
      ja: 'フロストガラス',
    },
    preview: 'glass',
    group: 'editorial',
  },
  {
    id: 'double-hairline',
    name: '双细线精装烫印',
    names: {
      'zh-CN': '双细线精装烫印',
      'zh-TW': '雙細線精裝燙印',
      en: 'Double Hairline',
      ja: 'ダブルヘアライン',
    },
    preview: 'double-line',
    group: 'editorial',
  },
  {
    id: 'split-duo-badge',
    name: '双区分割徽章',
    names: {
      'zh-CN': '双区分割徽章',
      'zh-TW': '雙區分割徽章',
      en: 'Split Rail Badge',
      ja: 'スプリットバッジ',
    },
    preview: 'split-badge',
    group: 'editorial',
  },
  {
    id: 'soft-sculpt',
    name: '陶釉微浮雕',
    names: {
      'zh-CN': '陶釉微浮雕',
      'zh-TW': '陶釉微浮雕',
      en: 'Soft Sculpt',
      ja: 'ソフトスカルプト',
    },
    preview: 'sculpt',
    group: 'editorial',
  },
  {
    id: 'kinetic-underline-box',
    name: '底轨扫光框',
    names: {
      'zh-CN': '底轨扫光框',
      'zh-TW': '底軌掃光框',
      en: 'Kinetic Rail Box',
      ja: 'キネティック枠',
    },
    preview: 'kinetic-box',
    group: 'editorial',
  },
  {
    id: 'hover-bloom-ghost',
    name: '晕开柔光无框',
    names: {
      'zh-CN': '晕开柔光无框',
      'zh-TW': '暈開柔光無框',
      en: 'Hover Bloom',
      ja: 'ブルームゴースト',
    },
    preview: 'bloom-ghost',
    group: 'editorial',
  },
  {
    id: 'kinetic-roller-type',
    name: '竖标翻滚排印',
    names: {
      'zh-CN': '竖标翻滚排印',
      'zh-TW': '豎標翻滾排印',
      en: 'Roller Type',
      ja: 'ローラータイプ',
    },
    preview: 'roller',
    group: 'editorial',
  },
  {
    id: 'elastic-underline-badge',
    name: '弹性底线徽章',
    names: {
      'zh-CN': '弹性底线徽章',
      'zh-TW': '彈性底線徽章',
      en: 'Elastic Underline',
      ja: 'エラスティック下線',
    },
    preview: 'elastic-badge',
    group: 'editorial',
  },
  {
    id: 'spotlight-halo-touch',
    name: '聚光光晕触控',
    names: {
      'zh-CN': '聚光光晕触控',
      'zh-TW': '聚光光暈觸控',
      en: 'Spotlight Halo',
      ja: 'スポットライト光輪',
    },
    preview: 'halo',
    group: 'editorial',
  },
  {
    id: 'magnetic-pill-ring',
    name: '双轨环光胶囊',
    names: {
      'zh-CN': '双轨环光胶囊',
      'zh-TW': '雙軌環光膠囊',
      en: 'Double-Ring Pill',
      ja: 'ダブルリングピル',
    },
    preview: 'pill-ring',
    group: 'editorial',
  },
  {
    id: 'chamfer-octa-plate',
    name: '八角切角铭牌',
    names: {
      'zh-CN': '八角切角铭牌',
      'zh-TW': '八角切角銘牌',
      en: 'Chamfered Plate',
      ja: '八角面取りプレート',
    },
    preview: 'chamfer',
    group: 'craft',
  },
  {
    id: 'editorial-index-num',
    name: '编目引线牵引',
    names: {
      'zh-CN': '编目引线牵引',
      'zh-TW': '編目引線牽引',
      en: 'Leader Rule',
      ja: 'リーダーライン',
    },
    preview: 'leader',
    group: 'editorial',
  },
  {
    id: 'ribbon-fold-corner',
    name: '暗房折角相纸',
    names: {
      'zh-CN': '暗房折角相纸',
      'zh-TW': '暗房折角相紙',
      en: 'Folded Corner',
      ja: '折角プリントタブ',
    },
    preview: 'fold',
    group: 'craft',
  },
  {
    id: 'vertical-spine-pair',
    name: '双竖脊夹护框',
    names: {
      'zh-CN': '双竖脊夹护框',
      'zh-TW': '雙豎脊夾護框',
      en: 'Twin Spine',
      ja: '両袖スパイン枠',
    },
    preview: 'twin-spine',
    group: 'craft',
  },
  {
    id: 'frosted-ink-badge',
    name: '反色实体铭牌',
    names: {
      'zh-CN': '反色实体铭牌',
      'zh-TW': '反色實體銘牌',
      en: 'Inverted Plate',
      ja: '反転モノリス銘板',
    },
    preview: 'inverted-ink',
    group: 'editorial',
  },
  {
    id: 'museum-plinth-elevated',
    name: '美术馆浮台微影',
    names: {
      'zh-CN': '美术馆浮台微影',
      'zh-TW': '美術館浮台微影',
      en: 'Museum Plinth',
      ja: '美術館プリンス',
    },
    preview: 'plinth',
    group: 'craft',
  },
  {
    id: 'corner-reticle-marks',
    name: '暗房四角标尺',
    names: {
      'zh-CN': '暗房四角标尺',
      'zh-TW': '暗房四角標尺',
      en: 'Crop-Mark Corners',
      ja: '四隅クロップマーク',
    },
    preview: 'reticle',
    group: 'craft',
  },
  {
    id: 'twin-notch-ticket',
    name: '美术馆双缺口票',
    names: {
      'zh-CN': '美术馆双缺口票',
      'zh-TW': '美術館雙缺口票',
      en: 'Ticket Notch',
      ja: 'チケットノッチ',
    },
    preview: 'ticket',
    group: 'craft',
  },
  {
    id: 'split-curtain-lift',
    name: '显影上涌方框',
    names: {
      'zh-CN': '显影上涌方框',
      'zh-TW': '顯影上湧方框',
      en: 'Rise Frame',
      ja: '浸墨ライズ枠',
    },
    preview: 'rise-frame',
    group: 'craft',
  },
  {
    id: 'hairline-pill-notch',
    name: '双层凹槽胶囊',
    names: {
      'zh-CN': '双层凹槽胶囊',
      'zh-TW': '雙層凹槽膠囊',
      en: 'Groove Capsule',
      ja: 'グルーブカプセル',
    },
    preview: 'groove-pill',
    group: 'craft',
  },
  {
    id: 'diagonal-chevron-tab',
    name: '斜切尾翼导引',
    names: {
      'zh-CN': '斜切尾翼导引',
      'zh-TW': '斜切尾翼導引',
      en: 'Angled Tail Tab',
      ja: '斜めカットタブ',
    },
    preview: 'angled-tab',
    group: 'craft',
  },
  // 4388 Tier 2 (6)
  {
    id: 'dotted-stitch-folio',
    name: '手作针脚虚线',
    names: {
      'zh-CN': '手作针脚虚线',
      'zh-TW': '手作針腳虛線',
      en: 'Stitched Folio',
      ja: 'ステッチ破線枠',
    },
    preview: 'stitch',
    group: 'craft',
  },
  {
    id: 'sliding-pill-shutter',
    name: '斜扫快门滑幕',
    names: {
      'zh-CN': '斜扫快门滑幕',
      'zh-TW': '斜掃快門滑幕',
      en: 'Shutter Fill Pill',
      ja: 'シャッター幕ピル',
    },
    preview: 'shutter',
    group: 'craft',
  },
  {
    id: 'underline-orbit-dot',
    name: '悬浮星点底轨',
    names: {
      'zh-CN': '悬浮星点底轨',
      'zh-TW': '懸浮星點底軌',
      en: 'Orbit-Dot Rail',
      ja: '星点レール',
    },
    preview: 'orbit-dot',
    group: 'craft',
  },
  {
    id: 'slash-index-tab',
    name: '斜杠切分索引',
    names: {
      'zh-CN': '斜杠切分索引',
      'zh-TW': '斜槓切分索引',
      en: 'Oblique Slash',
      ja: 'スラッシュ索引',
    },
    preview: 'slash-tab',
    group: 'craft',
  },
  {
    id: 'contact-slip',
    name: '画册书签滑片',
    names: {
      'zh-CN': '画册书签滑片',
      'zh-TW': '畫冊書籤滑片',
      en: 'Slip-Tab Foil',
      ja: 'スリップタブ箔',
    },
    preview: 'contact-slip',
    group: 'craft',
  },
  {
    id: 'aperture-bezel',
    name: '光圈双环倒角',
    names: {
      'zh-CN': '光圈双环倒角',
      'zh-TW': '光圈雙環倒角',
      en: 'Aperture Bezel',
      ja: '絞りベゼル枠',
    },
    preview: 'aperture',
    group: 'craft',
  },
  // 4389 Soft-Minimal (5)
  {
    id: 'sm-kit-01',
    name: '柔弧发丝平框',
    names: {
      'zh-CN': '柔弧发丝平框',
      'zh-TW': '柔弧髮絲平框',
      en: 'Hairline Flat',
      ja: '柔弧ヘアライン枠',
    },
    preview: 'sm-flat',
    group: 'soft-minimal',
  },
  {
    id: 'sm-kit-02',
    name: '同心分段轨道',
    names: {
      'zh-CN': '同心分段轨道',
      'zh-TW': '同心分段軌道',
      en: 'Concentric Track',
      ja: '同心トラック切替',
    },
    preview: 'sm-track',
    group: 'soft-minimal',
  },
  {
    id: 'sm-kit-03',
    name: '克制胶囊筛片',
    names: {
      'zh-CN': '克制胶囊筛片',
      'zh-TW': '克制膠囊篩片',
      en: 'Quiet Capsule',
      ja: '控えめカプセル',
    },
    preview: 'sm-pill',
    group: 'soft-minimal',
  },
  {
    id: 'sm-kit-04',
    name: '柔弧底轨微亮',
    names: {
      'zh-CN': '柔弧底轨微亮',
      'zh-TW': '柔弧底軌微亮',
      en: 'Subtle Rail',
      ja: '柔弧ボトムレール',
    },
    preview: 'sm-rail',
    group: 'soft-minimal',
  },
  {
    id: 'sm-kit-05',
    name: '炭墨实底确认',
    names: {
      'zh-CN': '炭墨实底确认',
      'zh-TW': '炭墨實底確認',
      en: 'Ink Solid Action',
      ja: '墨ベタ確認ボタン',
    },
    preview: 'sm-solid',
    group: 'soft-minimal',
  },
];

export interface SiteScalePresetSpec {
  readonly id: SiteScalePresetId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly mul: number;
}

export const SITE_SCALE_PRESETS: readonly SiteScalePresetSpec[] = [
  {
    id: 'compact',
    name: '紧凑',
    names: { 'zh-CN': '紧凑', 'zh-TW': '緊湊', en: 'Compact', ja: 'コンパクト' },
    mul: 0.9,
  },
  {
    id: 'standard',
    name: '标准',
    names: { 'zh-CN': '标准', 'zh-TW': '標準', en: 'Standard', ja: '標準' },
    mul: 1.0,
  },
  {
    id: 'display',
    name: '展示',
    names: { 'zh-CN': '展示', 'zh-TW': '展示', en: 'Display', ja: 'ディスプレイ' },
    mul: 1.12,
  },
];

export const SURFACE_TONES: readonly {
  readonly id: SurfaceToneId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
}[] = [
  {
    id: 'follow',
    name: '跟随全站',
    names: { 'zh-CN': '跟随全站', 'zh-TW': '跟隨全站', en: 'Follow site', ja: 'サイト基準に従う' },
  },
  {
    id: 'base',
    name: '主底',
    names: { 'zh-CN': '主底', 'zh-TW': '主底', en: 'Base', ja: 'ベース' },
  },
  {
    id: 'alt',
    name: '微换底',
    names: { 'zh-CN': '微换底', 'zh-TW': '微換底', en: 'Alt', ja: 'アクセント地' },
  },
  {
    id: 'darkroom',
    name: '深暗房',
    names: { 'zh-CN': '深暗房', 'zh-TW': '深暗房', en: 'Darkroom', ja: '深暗室' },
  },
  {
    id: 'paper',
    name: '柔暖纸',
    names: { 'zh-CN': '柔暖纸', 'zh-TW': '柔暖紙', en: 'Paper', ja: 'ウォーム紙' },
  },
];

export const SURFACE_SPACINGS: readonly {
  readonly id: SurfaceSpacingId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly py: string | null;
}[] = [
  {
    id: 'follow',
    name: '跟随全站',
    names: { 'zh-CN': '跟随全站', 'zh-TW': '跟隨全站', en: 'Follow site', ja: 'サイト基準に従う' },
    py: null,
  },
  {
    id: 'compact',
    name: '紧凑 28px',
    names: {
      'zh-CN': '紧凑 28px',
      'zh-TW': '緊湊 28px',
      en: 'Compact 28px',
      ja: 'コンパクト 28px',
    },
    py: '28px',
  },
  {
    id: 'standard',
    name: '标准 52px',
    names: { 'zh-CN': '标准 52px', 'zh-TW': '標準 52px', en: 'Standard 52px', ja: '標準 52px' },
    py: '52px',
  },
  {
    id: 'generous',
    name: '宽裕 88px',
    names: { 'zh-CN': '宽裕 88px', 'zh-TW': '寬裕 88px', en: 'Generous 88px', ja: 'ゆったり 88px' },
    py: '88px',
  },
];

export const SURFACE_WIDTHS: readonly {
  readonly id: SurfaceWidthId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly maxW: string | null;
}[] = [
  {
    id: 'follow',
    name: '跟随全站',
    names: { 'zh-CN': '跟随全站', 'zh-TW': '跟隨全站', en: 'Follow site', ja: 'サイト基準に従う' },
    maxW: null,
  },
  {
    id: 'standard',
    name: '标准 1080px',
    names: {
      'zh-CN': '标准 1080px',
      'zh-TW': '標準 1080px',
      en: 'Standard 1080px',
      ja: '標準 1080px',
    },
    maxW: '1080px',
  },
  {
    id: 'wide',
    name: '宽展 1360px',
    names: {
      'zh-CN': '宽展 1360px',
      'zh-TW': '寬展 1360px',
      en: 'Wide 1360px',
      ja: 'ワイド 1360px',
    },
    maxW: '1360px',
  },
  {
    id: 'full',
    name: '通栏 100%',
    names: { 'zh-CN': '通栏 100%', 'zh-TW': '通欄 100%', en: 'Full 100%', ja: '全幅 100%' },
    maxW: '100%',
  },
];

export const SURFACE_SEAMS: readonly {
  readonly id: SurfaceSeamId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
}[] = [
  {
    id: 'follow',
    name: '跟随全站',
    names: { 'zh-CN': '跟随全站', 'zh-TW': '跟隨全站', en: 'Follow site', ja: 'サイト基準に従う' },
  },
  {
    id: 'whitespace',
    name: '大留白',
    names: { 'zh-CN': '大留白', 'zh-TW': '大留白', en: 'Whitespace', ja: '広い余白' },
  },
  {
    id: 'hairline',
    name: '1px 极细线',
    names: { 'zh-CN': '1px 极细线', 'zh-TW': '1px 極細線', en: '1px Hairline', ja: '1px 極細罫線' },
  },
  {
    id: 'tone-shift',
    name: '微换底色',
    names: { 'zh-CN': '微换底色', 'zh-TW': '微換底色', en: 'Tone shift', ja: '微トーン切替' },
  },
  {
    id: 'soft-arc',
    name: '柔和浅弧',
    names: { 'zh-CN': '柔和浅弧', 'zh-TW': '柔和淺弧', en: 'Soft arc', ja: '緩やかな弧' },
  },
  {
    id: 'slant-cut',
    name: '微斜切',
    names: { 'zh-CN': '微斜切', 'zh-TW': '微斜切', en: 'Slant cut', ja: '斜めカット' },
  },
  {
    id: 'paper-mist',
    name: '单色纸雾羽化',
    names: {
      'zh-CN': '单色纸雾羽化',
      'zh-TW': '單色紙霧羽化',
      en: 'Paper mist',
      ja: '単色フェードぼかし',
    },
  },
];

export interface ScrollTransitionSpec {
  readonly id: ScrollTransitionId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly tier: 'none' | 'light' | 'heavy';
}

export const SCROLL_TRANSITIONS: readonly ScrollTransitionSpec[] = [
  {
    id: 'none',
    name: '无 · 静谧自然滚动',
    names: {
      'zh-CN': '无 · 静谧自然滚动',
      'zh-TW': '無 · 靜謐自然捲動',
      en: 'None · Quiet natural scroll',
      ja: 'なし · 自然スクロール',
    },
    tier: 'none',
  },
  {
    id: 'stack-cover',
    name: '叠页上盖',
    names: { 'zh-CN': '叠页上盖', 'zh-TW': '疊頁上蓋', en: 'Stack cover', ja: '重ねスライド' },
    tier: 'light',
  },
  {
    id: 'curtain-reveal',
    name: '卷帘揭幕',
    names: { 'zh-CN': '卷帘揭幕', 'zh-TW': '捲簾揭幕', en: 'Curtain reveal', ja: 'カーテン展開' },
    tier: 'light',
  },
  {
    id: 'soft-glow',
    name: '柔光渐显',
    names: { 'zh-CN': '柔光渐显', 'zh-TW': '柔光漸顯', en: 'Soft glow', ja: 'ソフトフェード' },
    tier: 'light',
  },
  {
    id: 'micro-parallax',
    name: '微视差',
    names: { 'zh-CN': '微视差', 'zh-TW': '微視差', en: 'Micro parallax', ja: 'マイクロ視差' },
    tier: 'light',
  },
  {
    id: 'iris-open',
    name: '光圈旋开',
    names: { 'zh-CN': '光圈旋开', 'zh-TW': '光圈旋開', en: 'Iris open', ja: '絞りオープン' },
    tier: 'heavy',
  },
  {
    id: 'diagonal-blade',
    name: '斜刃切幕',
    names: { 'zh-CN': '斜刃切幕', 'zh-TW': '斜刃切幕', en: 'Diagonal blade', ja: '斜めブレード' },
    tier: 'heavy',
  },
  {
    id: 'louver-blinds',
    name: '建筑百叶',
    names: {
      'zh-CN': '建筑百叶',
      'zh-TW': '建築百葉',
      en: 'Louver blinds',
      ja: 'ルーバーブラインド',
    },
    tier: 'heavy',
  },
  {
    id: 'split-doors',
    name: '双帘对开',
    names: { 'zh-CN': '双帘对开', 'zh-TW': '雙簾對開', en: 'Split doors', ja: '両開きドア' },
    tier: 'heavy',
  },
  {
    id: 'focus-dissolve',
    name: '35mm 跟焦溶切',
    names: {
      'zh-CN': '35mm 跟焦溶切',
      'zh-TW': '35mm 跟焦溶切',
      en: '35mm Focus dissolve',
      ja: '35mm フォーカス溶暗',
    },
    tier: 'heavy',
  },
  {
    id: 'horizon-wash',
    name: '天际溶光',
    names: {
      'zh-CN': '天际溶光',
      'zh-TW': '天際溶光',
      en: 'Horizon wash',
      ja: 'ホライズンウォッシュ',
    },
    tier: 'heavy',
  },
  {
    id: 'concentric-ripple',
    name: '同心水波',
    names: { 'zh-CN': '同心水波', 'zh-TW': '同心水波', en: 'Concentric ripple', ja: '同心波紋' },
    tier: 'heavy',
  },
  {
    id: 'prism-diamond',
    name: '棱镜菱窗',
    names: { 'zh-CN': '棱镜菱窗', 'zh-TW': '稜鏡菱窗', en: 'Prism diamond', ja: 'プリズムダイヤ' },
    tier: 'heavy',
  },
  {
    id: 'film-advance',
    name: '胶片过片',
    names: { 'zh-CN': '胶片过片', 'zh-TW': '底片過片', en: 'Film advance', ja: 'フィルム送り' },
    tier: 'heavy',
  },
];

export interface HeadingGroupSpec {
  readonly id: HeadingGroupId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly count: number;
}

export const HEADING_GROUPS: readonly HeadingGroupSpec[] = [
  {
    id: 'minimal',
    name: '极简轻量',
    names: { 'zh-CN': '极简轻量', 'zh-TW': '極簡輕量', en: 'Minimal', ja: 'ミニマル' },
    count: 6,
  },
  {
    id: 'editorial',
    name: '标准编辑',
    names: { 'zh-CN': '标准编辑', 'zh-TW': '標準編輯', en: 'Editorial', ja: 'エディトリアル' },
    count: 11,
  },
  {
    id: 'poster',
    name: '强张力海报',
    names: { 'zh-CN': '强张力海报', 'zh-TW': '強張力海報', en: 'Poster', ja: 'ポスター' },
    count: 12,
  },
  {
    id: 'catalog',
    name: '编目展签',
    names: { 'zh-CN': '编目展签', 'zh-TW': '編目展籤', en: 'Catalog', ja: 'カタログ' },
    count: 3,
  },
];

export interface HeadingPresetSpec {
  readonly id: HeadingPresetId;
  readonly name: string;
  readonly names: ThemeCatalogNames;
  readonly group: HeadingGroupId;
  readonly kind: 'clean' | 'tag' | 'footnote' | 'lockup';
  readonly thumb: string;
}

export const HEADING_PRESETS: readonly HeadingPresetSpec[] = [
  // minimal (6)
  {
    id: 'light-subtitle-clean',
    name: '轻量小标题',
    names: {
      'zh-CN': '轻量小标题',
      'zh-TW': '輕量小標題',
      en: 'Clean Subtitle',
      ja: 'クリーン小見出し',
    },
    group: 'minimal',
    kind: 'clean',
    thumb: 'sub-clean',
  },
  {
    id: 'light-section-tag',
    name: '短线隔断签',
    names: {
      'zh-CN': '短线隔断签',
      'zh-TW': '短線隔斷籤',
      en: 'Section Tag',
      ja: 'セクションタグ',
    },
    group: 'minimal',
    kind: 'tag',
    thumb: 'sec-tag',
  },
  {
    id: 'light-micro-footnote',
    name: '等宽微注脚',
    names: {
      'zh-CN': '等宽微注脚',
      'zh-TW': '等寬微註腳',
      en: 'Micro Footnote',
      ja: '等幅マイクロ注記',
    },
    group: 'minimal',
    kind: 'footnote',
    thumb: 'micro-foot',
  },
  {
    id: 'lockup-minimal-stair',
    name: '极简阶梯',
    names: {
      'zh-CN': '极简阶梯',
      'zh-TW': '極簡階梯',
      en: 'Minimal Stair',
      ja: 'ミニマル階段組版',
    },
    group: 'minimal',
    kind: 'lockup',
    thumb: 'stair',
  },
  {
    id: 'lockup-capsule-horizon',
    name: '胶囊地平线',
    names: {
      'zh-CN': '胶囊地平线',
      'zh-TW': '膠囊地平線',
      en: 'Capsule Horizon',
      ja: 'カプセル地平線',
    },
    group: 'minimal',
    kind: 'lockup',
    thumb: 'capsule',
  },
  {
    id: 'lockup-baseline',
    name: '基线横齐',
    names: {
      'zh-CN': '基线横齐',
      'zh-TW': '基線橫齊',
      en: 'Baseline',
      ja: 'ベースライン揃え',
    },
    group: 'minimal',
    kind: 'lockup',
    thumb: 'baseline',
  },

  // editorial (11)
  {
    id: 'lockup-editorial',
    name: '编辑部标准头',
    names: {
      'zh-CN': '编辑部标准头',
      'zh-TW': '編輯部標準頭',
      en: 'Editorial Standard',
      ja: '標準エディトリアル',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'editorial',
  },
  {
    id: 'lockup-stagger',
    name: '错落双行',
    names: {
      'zh-CN': '错落双行',
      'zh-TW': '錯落雙行',
      en: 'Staggered',
      ja: '段違い二行',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'stagger',
  },
  {
    id: 'lockup-split',
    name: '左右双栏对望',
    names: {
      'zh-CN': '左右双栏对望',
      'zh-TW': '左右雙欄對望',
      en: 'Split Columns',
      ja: '左右二段分割',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'split',
  },
  {
    id: 'lockup-watermark',
    name: '水印衬底',
    names: {
      'zh-CN': '水印衬底',
      'zh-TW': '浮水印襯底',
      en: 'Watermark',
      ja: '透かし背景',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'watermark',
  },
  {
    id: 'lockup-index-rail',
    name: '左侧索引轨',
    names: {
      'zh-CN': '左侧索引轨',
      'zh-TW': '左側索引軌',
      en: 'Index Rail',
      ja: '左索引レール',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'index-rail',
  },
  {
    id: 'lockup-monograph-folio',
    name: '专著扉页',
    names: {
      'zh-CN': '专著扉页',
      'zh-TW': '專著扉頁',
      en: 'Monograph Folio',
      ja: 'モノグラフ扉',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'monograph',
  },
  {
    id: 'lockup-catalog-band',
    name: '编目横带',
    names: {
      'zh-CN': '编目横带',
      'zh-TW': '編目橫帶',
      en: 'Catalog Band',
      ja: 'カタログ帯',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'band',
  },
  {
    id: 'lockup-gallery-plinth',
    name: '展台基座',
    names: {
      'zh-CN': '展台基座',
      'zh-TW': '展台基座',
      en: 'Gallery Plinth',
      ja: 'ギャラリー台座',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'plinth',
  },
  {
    id: 'lockup-cinema-credit',
    name: '影展片头铭',
    names: {
      'zh-CN': '影展片头铭',
      'zh-TW': '影展片頭銘',
      en: 'Cinema Credit',
      ja: 'シネマクレジット',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'cinema',
  },
  {
    id: 'lockup-asymmetric-folio',
    name: '非对称对开',
    names: {
      'zh-CN': '非对称对开',
      'zh-TW': '非對稱對開',
      en: 'Asymmetric Folio',
      ja: '非対称フォリオ',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'asym',
  },
  {
    id: 'lockup-editorial-mast',
    name: '刊头中轴',
    names: {
      'zh-CN': '刊头中轴',
      'zh-TW': '刊頭中軸',
      en: 'Editorial Mast',
      ja: 'マストヘッド中軸',
    },
    group: 'editorial',
    kind: 'lockup',
    thumb: 'mast',
  },

  // poster (12)
  {
    id: 'lockup-duotone-stroke',
    name: '双色描边字',
    names: {
      'zh-CN': '双色描边字',
      'zh-TW': '雙色描邊字',
      en: 'Duotone Stroke',
      ja: '二色アウトライン',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'stroke',
  },
  {
    id: 'lockup-superscript-index',
    name: '上标序号海报',
    names: {
      'zh-CN': '上标序号海报',
      'zh-TW': '上標序號海報',
      en: 'Superscript Index',
      ja: '上付き番号ポスター',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'super',
  },
  {
    id: 'lockup-diagonal-balance',
    name: '对角张力',
    names: {
      'zh-CN': '对角张力',
      'zh-TW': '對角張力',
      en: 'Diagonal Balance',
      ja: '対角バランス',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'diag',
  },
  {
    id: 'lockup-band-backdrop',
    name: '色带衬背',
    names: {
      'zh-CN': '色带衬背',
      'zh-TW': '色帶襯背',
      en: 'Band Backdrop',
      ja: 'カラー帯背景',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'backdrop',
  },
  {
    id: 'lockup-giant-scale-clash',
    name: '6:1 巨字反差',
    names: {
      'zh-CN': '6:1 巨字反差',
      'zh-TW': '6:1 巨字反差',
      en: 'Giant Scale Clash',
      ja: '6:1 ジャイアント対比',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'giant',
  },
  {
    id: 'lockup-kinetic-cascade',
    name: '阶梯瀑布字',
    names: {
      'zh-CN': '阶梯瀑布字',
      'zh-TW': '階梯瀑布字',
      en: 'Kinetic Cascade',
      ja: '段階カスケード',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'cascade',
  },
  {
    id: 'lockup-right-flush-monograph',
    name: '右齐专著',
    names: {
      'zh-CN': '右齐专著',
      'zh-TW': '右齊專著',
      en: 'Right-Flush Monograph',
      ja: '右揃えモノグラフ',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'right-flush',
  },
  {
    id: 'lockup-crosshair-folio',
    name: '十字四象限',
    names: {
      'zh-CN': '十字四象限',
      'zh-TW': '十字四象限',
      en: 'Crosshair Folio',
      ja: 'クロスヘア四象限',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'crosshair',
  },
  {
    id: 'lockup-inverted-slab',
    name: '反色展牌',
    names: {
      'zh-CN': '反色展牌',
      'zh-TW': '反色展牌',
      en: 'Inverted Slab',
      ja: '反転スラブ',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'inverted',
  },
  {
    id: 'lockup-split-folio-serif',
    name: '衬线分栏大字',
    names: {
      'zh-CN': '衬线分栏大字',
      'zh-TW': '襯線分欄大字',
      en: 'Split Folio Serif',
      ja: 'セリフ分割大見出し',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'split-serif',
  },
  {
    id: 'lockup-floating-index-tag',
    name: '悬浮索引标牌',
    names: {
      'zh-CN': '悬浮索引标牌',
      'zh-TW': '懸浮索引標牌',
      en: 'Floating Index Tag',
      ja: 'フローティング索引タグ',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'float-tag',
  },
  {
    id: 'lockup-kunsthalle-poster',
    name: '美术馆海报',
    names: {
      'zh-CN': '美术馆海报',
      'zh-TW': '美術館海報',
      en: 'Kunsthalle Poster',
      ja: '美術館ポスター',
    },
    group: 'poster',
    kind: 'lockup',
    thumb: 'kunsthalle',
  },

  // catalog (3)
  {
    id: 'lockup-ledger-sheet',
    name: '账本横线表',
    names: {
      'zh-CN': '账本横线表',
      'zh-TW': '帳本橫線表',
      en: 'Ledger Sheet',
      ja: '台帳罫線表',
    },
    group: 'catalog',
    kind: 'lockup',
    thumb: 'ledger',
  },
  {
    id: 'lockup-bookplate-hanging',
    name: '藏书票垂签',
    names: {
      'zh-CN': '藏书票垂签',
      'zh-TW': '藏書票垂籤',
      en: 'Bookplate Hanging',
      ja: '蔵書票タグ',
    },
    group: 'catalog',
    kind: 'lockup',
    thumb: 'bookplate',
  },
  {
    id: 'lockup-widescreen-split',
    name: '宽银幕双栏签',
    names: {
      'zh-CN': '宽银幕双栏签',
      'zh-TW': '寬銀幕雙欄籤',
      en: 'Widescreen Split',
      ja: 'ワイドスクリーン二段組',
    },
    group: 'catalog',
    kind: 'lockup',
    thumb: 'widescreen',
  },
];

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderHeadingThumbnailSvg(
  preset: Pick<HeadingPresetSpec, 'thumb'> | string,
): string {
  const thumbKey =
    typeof preset === 'string'
      ? (HEADING_PRESETS.find((item) => item.id === preset)?.thumb ?? preset)
      : preset.thumb;
  const ink = '#e6e8ed';
  const muted = 'rgba(230,232,237,0.45)';
  const gold = '#ddc28e';
  const line = 'rgba(230,232,237,0.22)';
  const map: Readonly<Record<string, string>> = {
    'sub-clean': `<rect x="8" y="18" width="44" height="5" rx="1" fill="${ink}"/><rect x="8" y="27" width="68" height="3" rx="1" fill="${muted}"/>`,
    'sec-tag': `<line x1="8" y1="22" x2="24" y2="22" stroke="${gold}" stroke-width="1.5"/><rect x="29" y="19" width="42" height="5" rx="1" fill="${ink}"/>`,
    'micro-foot': `<rect x="8" y="20" width="20" height="4" rx="1" fill="${gold}"/><rect x="34" y="20" width="54" height="4" rx="1" fill="${muted}"/>`,
    stair: `<rect x="8" y="11" width="22" height="3" rx="1" fill="${gold}"/><rect x="16" y="18" width="44" height="6" rx="1" fill="${ink}"/><rect x="28" y="28" width="50" height="3" rx="1" fill="${muted}"/>`,
    capsule: `<rect x="8" y="13" width="28" height="9" rx="4.5" fill="none" stroke="${gold}" stroke-width="1"/><line x1="40" y1="17.5" x2="96" y2="17.5" stroke="${line}" stroke-width="1"/><rect x="8" y="27" width="54" height="6" rx="1" fill="${ink}"/>`,
    baseline: `<rect x="8" y="16" width="42" height="9" rx="1" fill="${ink}"/><rect x="56" y="20" width="40" height="4" rx="1" fill="${muted}"/><line x1="8" y1="30" x2="96" y2="30" stroke="${line}" stroke-width="1"/>`,
    editorial: `<rect x="8" y="10" width="16" height="3" rx="1" fill="${gold}"/><rect x="8" y="17" width="52" height="7" rx="1" fill="${ink}"/><rect x="8" y="28" width="70" height="3" rx="1" fill="${muted}"/>`,
    stagger: `<rect x="8" y="10" width="40" height="6" rx="1" fill="${ink}"/><rect x="30" y="20" width="54" height="6" rx="1" fill="${gold}"/><rect x="30" y="30" width="42" height="3" rx="1" fill="${muted}"/>`,
    split: `<rect x="8" y="14" width="38" height="9" rx="1" fill="${ink}"/><line x1="52" y1="12" x2="52" y2="34" stroke="${line}" stroke-width="1"/><rect x="58" y="14" width="38" height="3" rx="1" fill="${gold}"/><rect x="58" y="21" width="34" height="3" rx="1" fill="${muted}"/>`,
    watermark: `<rect x="16" y="8" width="72" height="24" rx="2" fill="rgba(221,194,142,0.12)"/><rect x="10" y="17" width="54" height="8" rx="1" fill="${ink}"/><rect x="10" y="28" width="36" height="3" rx="1" fill="${gold}"/>`,
    'index-rail': `<line x1="18" y1="8" x2="18" y2="36" stroke="${gold}" stroke-width="1.5"/><rect x="8" y="12" width="6" height="6" rx="1" fill="${gold}"/><rect x="24" y="13" width="52" height="7" rx="1" fill="${ink}"/><rect x="24" y="24" width="64" height="3" rx="1" fill="${muted}"/>`,
    monograph: `<rect x="28" y="10" width="48" height="3" rx="1" fill="${gold}"/><rect x="18" y="17" width="68" height="8" rx="1" fill="${ink}"/><line x1="34" y1="29" x2="70" y2="29" stroke="${line}" stroke-width="1"/>`,
    band: `<rect x="6" y="12" width="92" height="20" rx="1" fill="rgba(255,255,255,0.06)" stroke="${line}"/><rect x="12" y="17" width="46" height="6" rx="1" fill="${ink}"/><rect x="68" y="19" width="24" height="4" rx="1" fill="${gold}"/>`,
    plinth: `<rect x="10" y="11" width="48" height="7" rx="1" fill="${ink}"/><line x1="8" y1="24" x2="96" y2="24" stroke="${gold}" stroke-width="1.5"/><rect x="10" y="28" width="36" height="3" rx="1" fill="${muted}"/>`,
    cinema: `<rect x="24" y="11" width="56" height="3" rx="1" fill="${muted}"/><rect x="14" y="18" width="76" height="7" rx="1" fill="${ink}"/><rect x="34" y="29" width="36" height="3" rx="1" fill="${gold}"/>`,
    asym: `<rect x="8" y="11" width="46" height="8" rx="1" fill="${ink}"/><rect x="54" y="24" width="42" height="6" rx="1" fill="${gold}"/>`,
    mast: `<line x1="8" y1="10" x2="96" y2="10" stroke="${line}"/><rect x="22" y="15" width="60" height="8" rx="1" fill="${ink}"/><line x1="8" y1="28" x2="96" y2="28" stroke="${line}"/><rect x="38" y="31" width="28" height="3" rx="1" fill="${gold}"/>`,
    stroke: `<rect x="8" y="11" width="50" height="10" rx="1" fill="${ink}"/><rect x="22" y="24" width="60" height="10" rx="1" fill="none" stroke="${gold}" stroke-width="1.4"/>`,
    super: `<rect x="8" y="10" width="12" height="7" rx="1" fill="${gold}"/><rect x="23" y="14" width="66" height="13" rx="1" fill="${ink}"/><rect x="23" y="30" width="42" height="3" rx="1" fill="${muted}"/>`,
    diag: `<rect x="8" y="9" width="44" height="9" rx="1" fill="${ink}"/><rect x="52" y="24" width="44" height="9" rx="1" fill="${gold}"/>`,
    backdrop: `<rect x="6" y="16" width="92" height="14" rx="1" fill="rgba(221,194,142,0.22)"/><rect x="14" y="12" width="62" height="12" rx="1" fill="${ink}"/>`,
    giant: `<rect x="8" y="7" width="84" height="18" rx="1" fill="${ink}"/><rect x="8" y="29" width="28" height="4" rx="1" fill="${gold}"/>`,
    cascade: `<rect x="8" y="8" width="36" height="6" rx="1" fill="${ink}"/><rect x="22" y="17" width="44" height="6" rx="1" fill="${ink}"/><rect x="38" y="26" width="50" height="6" rx="1" fill="${gold}"/>`,
    'right-flush': `<rect x="44" y="10" width="52" height="4" rx="1" fill="${gold}"/><rect x="24" y="17" width="72" height="9" rx="1" fill="${ink}"/><rect x="52" y="30" width="44" height="3" rx="1" fill="${muted}"/>`,
    crosshair: `<line x1="52" y1="6" x2="52" y2="38" stroke="${line}"/><line x1="6" y1="22" x2="98" y2="22" stroke="${line}"/><rect x="12" y="11" width="32" height="6" rx="1" fill="${ink}"/><rect x="58" y="26" width="32" height="6" rx="1" fill="${gold}"/>`,
    inverted: `<rect x="6" y="8" width="92" height="28" rx="2" fill="${gold}"/><rect x="14" y="15" width="54" height="8" rx="1" fill="#14120e"/><rect x="14" y="26" width="32" height="3" rx="1" fill="rgba(20,18,14,0.65)"/>`,
    'split-serif': `<rect x="8" y="10" width="42" height="14" rx="1" fill="${ink}"/><rect x="56" y="12" width="40" height="4" rx="1" fill="${gold}"/><rect x="56" y="20" width="34" height="4" rx="1" fill="${muted}"/>`,
    'float-tag': `<rect x="68" y="8" width="28" height="9" rx="1" fill="${gold}"/><rect x="8" y="18" width="66" height="10" rx="1" fill="${ink}"/><rect x="8" y="31" width="40" height="3" rx="1" fill="${muted}"/>`,
    kunsthalle: `<rect x="8" y="7" width="24" height="3" rx="1" fill="${gold}"/><rect x="8" y="13" width="88" height="14" rx="1" fill="${ink}"/><line x1="8" y1="32" x2="96" y2="32" stroke="${line}"/>`,
    ledger: `<line x1="8" y1="10" x2="96" y2="10" stroke="${line}"/><rect x="8" y="13" width="46" height="6" rx="1" fill="${ink}"/><line x1="8" y1="23" x2="96" y2="23" stroke="${line}"/><rect x="8" y="26" width="26" height="4" rx="1" fill="${gold}"/><rect x="62" y="26" width="34" height="4" rx="1" fill="${muted}"/><line x1="8" y1="34" x2="96" y2="34" stroke="${line}"/>`,
    bookplate: `<rect x="26" y="6" width="52" height="30" rx="1" fill="none" stroke="${gold}" stroke-width="1.2"/><rect x="34" y="14" width="36" height="6" rx="1" fill="${ink}"/><rect x="38" y="24" width="28" height="3" rx="1" fill="${muted}"/>`,
    widescreen: `<rect x="8" y="14" width="24" height="4" rx="1" fill="${gold}"/><rect x="36" y="13" width="42" height="8" rx="1" fill="${ink}"/><rect x="82" y="15" width="14" height="4" rx="1" fill="${muted}"/><line x1="8" y1="28" x2="96" y2="28" stroke="${line}"/>`,
  };
  const inner = map[thumbKey] ?? map['editorial']!;
  return `<svg viewBox="0 0 104 44" fill="none" aria-hidden="true">${inner}</svg>`;
}

export interface HeadingLockupData {
  readonly headerTitle?: string | undefined;
  readonly headerKicker?: string | undefined;
  readonly headerSub?: string | undefined;
  readonly headerNum?: string | undefined;
  readonly headerMeta?: string | undefined;
  readonly title?: string | undefined;
  readonly kicker?: string | undefined;
  readonly sub?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly heading?: string | undefined;
  readonly headline?: string | undefined;
  readonly num?: string | undefined;
  readonly meta?: string | undefined;
}

export function renderHeadingLockupHtml(
  presetId: string | undefined,
  data: HeadingLockupData = {},
): string {
  if (!presetId) return '';
  const preset = HEADING_PRESETS.find((item) => item.id === presetId);
  if (!preset) return '';
  const title = String(
    data.headerTitle ?? data.title ?? data.heading ?? data.headline ?? '',
  ).trim();
  const kicker = String(data.headerKicker ?? data.kicker ?? '').trim();
  const sub = String(data.headerSub ?? data.sub ?? data.subtitle ?? '').trim();
  const num = String(data.headerNum ?? data.num ?? '').trim();
  const meta = String(data.headerMeta ?? data.meta ?? '').trim();
  if (!title && !kicker && !sub && !num && !meta) return '';

  const parts = [
    num ? `<span class="psb-lk-num num" aria-hidden="true">${escapeHtml(num)}</span>` : '',
    kicker ? `<span class="psb-lk-kicker">${escapeHtml(kicker)}</span>` : '',
    title ? `<h2 class="psb-lk-title">${escapeHtml(title)}</h2>` : '',
    sub ? `<p class="psb-lk-sub">${escapeHtml(sub)}</p>` : '',
    meta ? `<span class="psb-lk-meta num">${escapeHtml(meta)}</span>` : '',
  ].filter(Boolean);

  return `<header class="psb-lockup psb-lockup--${escapeHtml(preset.id)}" data-header-preset="${escapeHtml(preset.id)}">${parts.join('')}</header>`;
}

const SAFE_TOKEN_KEY_RE = /^(?:--)?[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/u;
const UNSAFE_CSS_VALUE_RE =
  /\b(?:url|image-set|-webkit-image-set|image|src|expression)\s*\(|@import|javascript\s*:/iu;

function hasUnsafeControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasBalancedParens(value: string): boolean {
  let depth = 0;
  for (let index = 0; index < value.length; index += 1) {
    const ch = value[index];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function formatSafeCssTokenValue(raw: unknown): string | null {
  if (typeof raw === 'boolean') return raw ? 'true' : 'false';
  if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed === '' ||
    trimmed.length > 256 ||
    hasUnsafeControlChars(trimmed) ||
    trimmed.includes(';') ||
    trimmed.includes('{') ||
    trimmed.includes('}') ||
    trimmed.includes('\\') ||
    trimmed.includes('/*') ||
    trimmed.includes('*/') ||
    !hasBalancedParens(trimmed) ||
    UNSAFE_CSS_VALUE_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function buildFamilyDefaultsCss(familyTokens?: FamilyManifest['tokens']): string {
  const defaults = familyTokens?.defaults;
  if (!defaults) return '';
  const decls: string[] = [];
  for (const key of Object.keys(defaults).sort()) {
    if (!SAFE_TOKEN_KEY_RE.test(key)) continue;
    const safeVal = formatSafeCssTokenValue(defaults[key]);
    if (safeVal === null) continue;
    const prop = key.startsWith('--') ? key : `--psb-family-${key}`;
    decls.push(`${prop}:${safeVal};`);
  }
  return decls.length === 0 ? '' : `:root{${decls.join('')}}`;
}

export function buildThemeTokensCss(
  theme?: SiteTheme,
  familyTokens?: FamilyManifest['tokens'],
): string {
  const pal = SITE_PALETTES.find((item) => item.id === theme?.palette) ?? SITE_PALETTES[0]!;
  const fp = SITE_FONT_PAIRS.find((item) => item.id === theme?.fontPair) ?? SITE_FONT_PAIRS[0]!;
  const rad =
    SITE_RADIUS_TIERS.find((item) => item.id === theme?.radiusTier) ?? SITE_RADIUS_TIERS[1]!;
  const sc =
    SITE_SCALE_PRESETS.find((item) => item.id === theme?.scalePreset) ?? SITE_SCALE_PRESETS[1]!;

  const familyLayer = buildFamilyDefaultsCss(familyTokens);

  const btnSelectors =
    ':is(.psb-btn,.psb-jump-cta,.eb-link-pill,.psb-dock-btn,.psb-mini-btn,.psb-lb-btn,.eb-det-back-btn,.eb-det-page-btn)';

  const lightOverrideCss = pal.isLight
    ? `
body[data-psb-light="true"]{background:${pal.bg};color:${pal.ink};}
body[data-psb-light="true"] .eb-header{background:${pal.bg};border-bottom-color:${pal.line};}
body[data-psb-light="true"] .eb-brand{color:${pal.ink};}
body[data-psb-light="true"] .eb-nav{color:${pal.muted};}
body[data-psb-light="true"] .eb-nav-btn[data-active='true']{color:${pal.accent};}
body[data-psb-light="true"] .eb-breadcrumb{background:${pal.bgAlt};border-bottom-color:${pal.line};color:${pal.muted};}
body[data-psb-light="true"] .eb-breadcrumb-btn{color:${pal.accent};}
body[data-psb-light="true"] .eb-sec{background:transparent;color:${pal.ink};border-top-color:${pal.line};}
body[data-psb-light="true"] .eb-h1,
body[data-psb-light="true"] .eb-h2,
body[data-psb-light="true"] .eb-topic-title,
body[data-psb-light="true"] .eb-tier-name,
body[data-psb-light="true"] .eb-quad-title,
body[data-psb-light="true"] .eb-map-card-title,
body[data-psb-light="true"] .eb-work-cap{color:${pal.ink};}
body[data-psb-light="true"] .eb-lead,
body[data-psb-light="true"] .eb-p,
body[data-psb-light="true"] .eb-tier-desc,
body[data-psb-light="true"] .eb-highlights,
body[data-psb-light="true"] .eb-quad-sub,
body[data-psb-light="true"] .eb-map-card-note{color:${pal.muted};}
body[data-psb-light="true"] .eb-gold-sub,
body[data-psb-light="true"] .eb-topic-dest,
body[data-psb-light="true"] .eb-author-sub,
body[data-psb-light="true"] .eb-tier-price,
body[data-psb-light="true"] .eb-work-cnt,
body[data-psb-light="true"] .eb-quad-go,
body[data-psb-light="true"] .eb-map-card-kicker{color:${pal.accent};}
body[data-psb-light="true"] .eb-tier,
body[data-psb-light="true"] .eb-quad-card,
body[data-psb-light="true"] .eb-map-card,
body[data-psb-light="true"] .eb-qr-box,
body[data-psb-light="true"] .eb-det-aside,
body[data-psb-light="true"] .eb-det-exif{background:${pal.bgAlt};border-color:${pal.line};color:${pal.ink};}
body[data-psb-light="true"] .eb-footer{background:${pal.bgAlt};border-top-color:${pal.line};color:${pal.muted};}
`
    : '';

  return `${familyLayer}
:root{
  --psb-bg:${pal.bg};
  --psb-bg-alt:${pal.bgAlt};
  --psb-ink:${pal.ink};
  --psb-muted:${pal.muted};
  --psb-accent:${pal.accent};
  --psb-accent-ink:${pal.accentInk};
  --psb-line:${pal.line};
  --psb-font-display:${fp.display};
  --psb-font-body:${fp.body};
  --psb-font-mono:${fp.mono};
  --psb-radius-card:${rad.card};
  --psb-radius-btn:${rad.btn};
  --psb-radius-inner:${rad.inner};
  --psb-radius-sm:${rad.btn};
  --psb-scale-mul:${String(sc.mul)};
}
html,body{overflow-x:clip;background:var(--psb-bg);color:var(--psb-ink);font-family:var(--psb-font-body);}
body{min-height:100dvh;}
.eb-h1{font-family:var(--psb-font-display);font-size:calc(36px * var(--psb-scale-mul));}
.eb-h2,.eb-topic-title,.eb-brand,.eb-tier-name,.eb-quad-title,.eb-map-card-title{font-family:var(--psb-font-display);}
.eb-h2{font-size:calc(21px * var(--psb-scale-mul));}
.eb-det-meta,.eb-det-exif-grid dd,.eb-work-cnt,.psb-lk-num,.psb-lk-meta{font-family:var(--psb-font-mono);font-variant-numeric:tabular-nums;}

/* Shared interactive button tokens (.psb-btn, .psb-jump-cta, .eb-link-pill, .psb-dock-btn, .psb-mini-btn, .psb-lb-btn) */
:root,body[data-psb-light="false"]{
  --psb-ease-editorial:cubic-bezier(0.22,1,0.36,1);
  --psb-btn-surface:color-mix(in srgb,var(--psb-ink) 7%,var(--psb-bg-alt));
  --psb-btn-surface-hover:color-mix(in srgb,var(--psb-ink) 13%,var(--psb-bg-alt));
  --psb-btn-hi:color-mix(in srgb,var(--psb-ink) 18%,transparent);
  --psb-btn-shadow-sm:0 1px 2px color-mix(in srgb,var(--psb-bg) 72%,transparent),0 5px 14px color-mix(in srgb,var(--psb-bg) 56%,transparent);
  --psb-btn-shadow-lg:0 3px 8px color-mix(in srgb,var(--psb-bg) 78%,transparent),0 12px 26px color-mix(in srgb,var(--psb-bg) 62%,transparent);
  --psb-btn-drop:color-mix(in srgb,var(--psb-bg) 68%,transparent);
  --psb-groove-gap:var(--psb-bg);
}
body[data-psb-light="true"]{
  --psb-btn-surface:color-mix(in srgb,var(--psb-bg) 82%,var(--psb-bg-alt));
  --psb-btn-surface-hover:var(--psb-bg);
  --psb-btn-hi:color-mix(in srgb,var(--psb-bg) 92%,transparent);
  --psb-btn-shadow-sm:0 1px 2px color-mix(in srgb,var(--psb-ink) 10%,transparent),0 4px 12px color-mix(in srgb,var(--psb-ink) 8%,transparent);
  --psb-btn-shadow-lg:0 3px 7px color-mix(in srgb,var(--psb-ink) 12%,transparent),0 10px 22px color-mix(in srgb,var(--psb-ink) 12%,transparent);
  --psb-btn-drop:color-mix(in srgb,var(--psb-ink) 16%,transparent);
  --psb-groove-gap:var(--psb-bg-alt);
}
${btnSelectors}{
  position:relative;isolation:isolate;box-sizing:border-box;
  display:inline-flex;align-items:center;justify-content:center;gap:6px;
  min-height:36px;cursor:pointer;text-decoration:none;font:inherit;
  border-radius:var(--psb-radius-btn);
  transition:background-color 180ms ease,color 180ms ease,border-color 180ms ease,box-shadow 200ms ease,transform 180ms var(--psb-ease-editorial),letter-spacing 200ms ease,filter 180ms ease,opacity 180ms ease;
}
.psb-dock-btn{min-height:34px;padding:6px 12px;font-size:12px;}
.psb-mini-btn{min-height:28px;padding:4px 10px;font-size:12px;}
.psb-lb-btn{min-width:40px;min-height:40px;padding:6px 12px;font-size:13px;}
${btnSelectors}:focus-visible{outline:2px solid var(--psb-accent);outline-offset:2px;}

/* 40 orthogonal button kits (8 classic + 21 Tier 1 + 6 Tier 2 + 5 Soft-Minimal) */
/* 1. minimal-rail */
body[data-button-kit='minimal-rail'] ${btnSelectors}{background:transparent;border:0;border-bottom:1.5px solid var(--psb-accent);border-radius:0;color:var(--psb-accent);padding:6px 2px;}
body[data-button-kit='minimal-rail'] ${btnSelectors}:hover,
body[data-button-kit='minimal-rail'] ${btnSelectors}:focus-visible{color:var(--psb-ink);border-bottom-color:var(--psb-ink);}

/* 2. serif-underline */
body[data-button-kit='serif-underline'] ${btnSelectors}{font-family:var(--psb-font-display);background:transparent;border:0;border-bottom:1px solid var(--psb-ink);border-radius:0;color:var(--psb-ink);padding:6px 4px;letter-spacing:0.08em;}
body[data-button-kit='serif-underline'] ${btnSelectors}:hover,
body[data-button-kit='serif-underline'] ${btnSelectors}:focus-visible{color:var(--psb-accent);border-bottom-color:var(--psb-accent);}

/* 3. editorial-pill */
body[data-button-kit='editorial-pill'] ${btnSelectors}{border-radius:999px;background:color-mix(in srgb,var(--psb-accent) 14%,transparent);border:1px solid color-mix(in srgb,var(--psb-accent) 48%,transparent);color:var(--psb-ink);padding:8px 18px;}
body[data-button-kit='editorial-pill'] ${btnSelectors}:hover,
body[data-button-kit='editorial-pill'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-accent) 24%,transparent);border-color:var(--psb-accent);}

/* 4. orb-arrow */
body[data-button-kit='orb-arrow'] ${btnSelectors}{border-radius:999px;background:var(--psb-bg-alt);border:1px solid var(--psb-accent);color:var(--psb-accent);padding:8px 16px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--psb-accent) 20%,transparent);}
body[data-button-kit='orb-arrow'] ${btnSelectors}:hover,
body[data-button-kit='orb-arrow'] ${btnSelectors}:focus-visible{background:var(--psb-accent);color:var(--psb-accent-ink);}

/* 5. curtain-fill */
body[data-button-kit='curtain-fill'] ${btnSelectors}{background:transparent;border:1px solid var(--psb-accent);color:var(--psb-accent);padding:9px 20px;overflow:hidden;}
body[data-button-kit='curtain-fill'] ${btnSelectors}::before{content:'';position:absolute;inset:0;z-index:-1;background:var(--psb-accent);transform:scaleX(0);transform-origin:left center;transition:transform 260ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='curtain-fill'] ${btnSelectors}:hover,
body[data-button-kit='curtain-fill'] ${btnSelectors}:focus-visible{color:var(--psb-accent-ink);border-color:var(--psb-accent);}
body[data-button-kit='curtain-fill'] ${btnSelectors}:hover::before,
body[data-button-kit='curtain-fill'] ${btnSelectors}:focus-visible::before{transform:scaleX(1);}

/* 6. gallery-tag */
body[data-button-kit='gallery-tag'] ${btnSelectors}{background:var(--psb-bg-alt);border:1px solid var(--psb-line);border-inline-start:3px solid var(--psb-accent);border-radius:2px;color:var(--psb-ink);padding:8px 16px;}
body[data-button-kit='gallery-tag'] ${btnSelectors}:hover,
body[data-button-kit='gallery-tag'] ${btnSelectors}:focus-visible{border-color:var(--psb-accent);background:color-mix(in srgb,var(--psb-accent) 12%,var(--psb-bg-alt));}

/* 7. monolith-slab (Bauhaus Offset Slab) */
body[data-button-kit='monolith-slab'] ${btnSelectors}{border-radius:0;background:var(--psb-accent);border:1.5px solid var(--psb-ink);box-shadow:3px 3px 0 var(--psb-ink);color:var(--psb-accent-ink);font-weight:600;padding:9px 20px;letter-spacing:0.05em;}
body[data-button-kit='monolith-slab'] ${btnSelectors}:hover,
body[data-button-kit='monolith-slab'] ${btnSelectors}:focus-visible{transform:translate(2px,2px);box-shadow:1px 1px 0 var(--psb-ink);}

/* 8. signal-dot-link (Live Signal Dot) */
body[data-button-kit='signal-dot-link'] ${btnSelectors}{border:0;border-radius:6px;background:color-mix(in srgb,var(--psb-ink) 3%,transparent);color:var(--psb-ink);padding:7px 14px;gap:8px;}
body[data-button-kit='signal-dot-link'] ${btnSelectors}::before{content:'';display:inline-block;inline-size:7px;block-size:7px;border-radius:999px;background:var(--psb-accent);flex-shrink:0;transition:inline-size 240ms var(--psb-ease-editorial),background-color 180ms ease;pointer-events:none;}
body[data-button-kit='signal-dot-link'] ${btnSelectors}:hover,
body[data-button-kit='signal-dot-link'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 8%,transparent);color:var(--psb-ink);}
body[data-button-kit='signal-dot-link'] ${btnSelectors}:hover::before,
body[data-button-kit='signal-dot-link'] ${btnSelectors}:focus-visible::before{inline-size:16px;}

/* 9. liquid-glass (Frosted Museum Glass) */
body[data-button-kit='liquid-glass'] ${btnSelectors}{border-radius:999px;border:1px solid color-mix(in srgb,var(--psb-ink) 24%,transparent);background:color-mix(in srgb,var(--psb-ink) 7%,transparent);backdrop-filter:blur(12px) saturate(130%);-webkit-backdrop-filter:blur(12px) saturate(130%);box-shadow:inset 0 1px 0 color-mix(in srgb,var(--psb-ink) 28%,transparent),var(--psb-btn-shadow-sm);color:var(--psb-ink);padding:8px 20px;overflow:clip;}
body[data-button-kit='liquid-glass'] ${btnSelectors}::before{content:'';position:absolute;inset:0;z-index:-1;border-radius:inherit;background:linear-gradient(180deg,color-mix(in srgb,var(--psb-ink) 12%,transparent) 0%,transparent 58%);opacity:0.8;pointer-events:none;transition:opacity 220ms ease;}
body[data-button-kit='liquid-glass'] ${btnSelectors}:hover,
body[data-button-kit='liquid-glass'] ${btnSelectors}:focus-visible{border-color:color-mix(in srgb,var(--psb-ink) 56%,transparent);background:color-mix(in srgb,var(--psb-ink) 13%,transparent);box-shadow:inset 0 1px 0 color-mix(in srgb,var(--psb-ink) 44%,transparent),var(--psb-btn-shadow-lg);transform:translateY(-1.5px);}
body[data-button-kit='liquid-glass'] ${btnSelectors}:hover::before,
body[data-button-kit='liquid-glass'] ${btnSelectors}:focus-visible::before{opacity:1;}

/* 10. double-hairline (Fine-Press Double Hairline) */
body[data-button-kit='double-hairline'] ${btnSelectors}{border-radius:2px;border:1px solid var(--psb-ink);outline:1px solid color-mix(in srgb,var(--psb-ink) 32%,transparent);outline-offset:2px;background:color-mix(in srgb,var(--psb-ink) 4%,transparent);color:var(--psb-ink);padding:8px 20px;letter-spacing:0.08em;}
body[data-button-kit='double-hairline'] ${btnSelectors}:hover{background:color-mix(in srgb,var(--psb-ink) 10%,transparent);outline:1px solid color-mix(in srgb,var(--psb-ink) 68%,transparent);outline-offset:3px;letter-spacing:0.11em;}
body[data-button-kit='double-hairline'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 10%,transparent);outline:2px solid var(--psb-accent);outline-offset:3px;letter-spacing:0.11em;}

/* 11. split-duo-badge (Split-Rail Index Button) */
body[data-button-kit='split-duo-badge'] ${btnSelectors}{border-radius:4px;border:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);background:color-mix(in srgb,var(--psb-ink) 5%,transparent);color:var(--psb-ink);padding:8px 34px 8px 16px;overflow:clip;}
body[data-button-kit='split-duo-badge'] ${btnSelectors}::after{content:'→';position:absolute;inset-block:0;inset-inline-end:0;inline-size:24px;display:grid;place-items:center;font-size:11px;border-inline-start:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);background:color-mix(in srgb,var(--psb-ink) 6%,transparent);color:var(--psb-ink);pointer-events:none;transition:background-color 200ms ease,color 200ms ease,border-color 200ms ease;}
body[data-button-kit='split-duo-badge'] ${btnSelectors}:hover,
body[data-button-kit='split-duo-badge'] ${btnSelectors}:focus-visible{border-color:var(--psb-ink);background:color-mix(in srgb,var(--psb-ink) 9%,transparent);}
body[data-button-kit='split-duo-badge'] ${btnSelectors}:hover::after,
body[data-button-kit='split-duo-badge'] ${btnSelectors}:focus-visible::after{background:var(--psb-accent);border-inline-start-color:var(--psb-ink);color:var(--psb-accent-ink);}

/* 12. soft-sculpt (Soft Ceramic Sculpt) */
body[data-button-kit='soft-sculpt'] ${btnSelectors}{border-radius:10px;border:1px solid color-mix(in srgb,var(--psb-ink) 16%,transparent);background:var(--psb-btn-surface);box-shadow:var(--psb-btn-shadow-sm),inset 0 1px 0 var(--psb-btn-hi);color:var(--psb-ink);padding:8px 18px;}
body[data-button-kit='soft-sculpt'] ${btnSelectors}:hover,
body[data-button-kit='soft-sculpt'] ${btnSelectors}:focus-visible{border-color:color-mix(in srgb,var(--psb-ink) 36%,transparent);background:var(--psb-btn-surface-hover);box-shadow:var(--psb-btn-shadow-lg),inset 0 1px 0 var(--psb-btn-hi);transform:translateY(-1.5px);}

/* 13. kinetic-underline-box (Kinetic Rail Gallery Frame) */
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}{border-radius:2px;border:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);background:color-mix(in srgb,var(--psb-ink) 4%,transparent);color:var(--psb-ink);padding:8px 18px;overflow:hidden;letter-spacing:0.05em;}
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}::after{content:'';position:absolute;inset-inline:0;inset-block-end:0;block-size:2px;background:var(--psb-accent);transform:scaleX(0);transform-origin:left center;transition:transform 280ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}:hover,
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}:focus-visible{border-color:color-mix(in srgb,var(--psb-ink) 64%,transparent);background:color-mix(in srgb,var(--psb-ink) 9%,transparent);}
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}:hover::after,
body[data-button-kit='kinetic-underline-box'] ${btnSelectors}:focus-visible::after{transform:scaleX(1);}

/* 14. hover-bloom-ghost (Hover-Bloom Borderless) */
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}{border:0;border-radius:10px;background:transparent;color:var(--psb-ink);padding:8px 16px;}
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}::after{content:'';position:absolute;inset-inline:14px;inset-block-end:4px;block-size:1px;background-image:radial-gradient(circle,color-mix(in srgb,var(--psb-ink) 46%,transparent) 0.75px,transparent 0.75px);background-size:5px 1px;background-repeat:repeat-x;pointer-events:none;transition:opacity 200ms ease;}
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}:hover,
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 11%,transparent);box-shadow:0 4px 18px color-mix(in srgb,var(--psb-ink) 9%,transparent);}
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}:hover::after,
body[data-button-kit='hover-bloom-ghost'] ${btnSelectors}:focus-visible::after{opacity:0;}

/* 15. kinetic-roller-type (Kinetic Roller Typography) */
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}{border:0;border-radius:0;background:transparent;color:var(--psb-ink);padding:8px 14px;gap:8px;letter-spacing:0.06em;overflow:clip;}
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}::before{content:'';display:inline-block;inline-size:2px;block-size:0.9em;background:var(--psb-accent);flex-shrink:0;transition:transform 220ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}::after{content:'';position:absolute;inset-inline:0;inset-block-end:0;block-size:1.5px;background:var(--psb-ink);transform:scaleX(0);transform-origin:left center;transition:transform 260ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}:hover,
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 5%,transparent);transform:translateY(-1px);}
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}:hover::after,
body[data-button-kit='kinetic-roller-type'] ${btnSelectors}:focus-visible::after{transform:scaleX(1);}

/* 16. elastic-underline-badge (Elastic Underline & Orb) */
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}{border:0;border-block-end:1px solid color-mix(in srgb,var(--psb-ink) 44%,transparent);border-radius:0;background:transparent;color:var(--psb-ink);padding:7px 12px;}
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}::after{content:'';position:absolute;inset-inline:0;inset-block-end:-1px;block-size:2px;background:var(--psb-accent);transform:scaleX(0);transform-origin:left center;transition:transform 280ms cubic-bezier(0.22,1.28,0.36,1);pointer-events:none;}
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}:hover,
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}:focus-visible{border-block-end-color:var(--psb-ink);background:color-mix(in srgb,var(--psb-ink) 5%,transparent);}
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}:hover::after,
body[data-button-kit='elastic-underline-badge'] ${btnSelectors}:focus-visible::after{transform:scaleX(1);}

/* 17. spotlight-halo-touch (Spotlight Halo Touch) */
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}{border:0;border-radius:999px;background:radial-gradient(ellipse 74% 68% at 50% 50%,color-mix(in srgb,var(--psb-ink) 8%,transparent) 0%,transparent 76%);color:var(--psb-ink);padding:8px 18px;}
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}::after{content:'';position:absolute;inset:-4px -8px;z-index:-1;border-radius:999px;background:radial-gradient(ellipse 95% 85% at 50% 50%,color-mix(in srgb,var(--psb-accent) 22%,transparent) 0%,transparent 74%);opacity:0;transform:scale(0.84);transition:opacity 240ms ease,transform 280ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}:hover,
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}:focus-visible{background:radial-gradient(ellipse 84% 76% at 50% 50%,color-mix(in srgb,var(--psb-ink) 12%,transparent) 0%,transparent 80%);}
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}:hover::after,
body[data-button-kit='spotlight-halo-touch'] ${btnSelectors}:focus-visible::after{opacity:1;transform:scale(1);}

/* 18. magnetic-pill-ring (Orbiting Double-Ring Pill) */
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}{border-radius:999px;border:1px solid color-mix(in srgb,var(--psb-ink) 22%,transparent);background:color-mix(in srgb,var(--psb-ink) 7%,transparent);color:var(--psb-ink);padding:8px 20px;}
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}::after{content:'';position:absolute;inset:-4.5px;border-radius:999px;border:1px solid color-mix(in srgb,var(--psb-ink) 36%,transparent);pointer-events:none;transition:inset 240ms var(--psb-ease-editorial),border-color 200ms ease,box-shadow 220ms ease;}
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}:hover,
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}:focus-visible{border-color:color-mix(in srgb,var(--psb-ink) 56%,transparent);background:color-mix(in srgb,var(--psb-ink) 13%,transparent);}
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}:hover::after,
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}:focus-visible::after{inset:-1.5px;border-color:var(--psb-accent);box-shadow:0 0 10px color-mix(in srgb,var(--psb-accent) 22%,transparent);}
body[data-button-kit='magnetic-pill-ring'] ${btnSelectors}:focus-visible{outline-offset:5px;}

/* 19. chamfer-octa-plate (Chamfered Architectural Plate) */
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}{border:0;border-radius:0;background:color-mix(in srgb,var(--psb-ink) 44%,transparent);clip-path:polygon(6.5px 0,calc(100% - 6.5px) 0,100% 6.5px,100% calc(100% - 6.5px),calc(100% - 6.5px) 100%,6.5px 100%,0 calc(100% - 6.5px),0 6.5px);color:var(--psb-ink);padding:9px 20px;letter-spacing:0.06em;overflow:hidden;}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}::before{content:'';position:absolute;inset:1px;z-index:-2;clip-path:polygon(5.9px 0,calc(100% - 5.9px) 0,100% 5.9px,100% calc(100% - 5.9px),calc(100% - 5.9px) 100%,5.9px 100%,0 calc(100% - 5.9px),0 5.9px);background:var(--psb-btn-surface);pointer-events:none;transition:background-color 200ms ease,inset 180ms ease;}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}::after{content:'';position:absolute;inset:1px;z-index:-1;clip-path:polygon(5.9px 0,calc(100% - 5.9px) 0,100% 5.9px,100% calc(100% - 5.9px),calc(100% - 5.9px) 100%,5.9px 100%,0 calc(100% - 5.9px),0 5.9px);background:linear-gradient(118deg,transparent 22%,color-mix(in srgb,var(--psb-ink) 22%,transparent) 48%,transparent 74%);background-size:260% 100%;background-position:115% 0;opacity:0.32;pointer-events:none;transition:background-position 500ms var(--psb-ease-editorial),opacity 200ms ease;}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:hover,
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:focus-visible{background:var(--psb-accent);}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:hover::before,
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:focus-visible::before{background:var(--psb-btn-surface-hover);}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:focus-visible::before{inset:2px;box-shadow:inset 0 0 0 1.5px var(--psb-accent);}
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:hover::after,
body[data-button-kit='chamfer-octa-plate'] ${btnSelectors}:focus-visible::after{background-position:-18% 0;opacity:1;}

/* 20. editorial-index-num (Editorial Leader-Rule Button) */
body[data-button-kit='editorial-index-num'] ${btnSelectors}{border:0;border-radius:3px;background:color-mix(in srgb,var(--psb-ink) 4%,transparent);color:var(--psb-ink);padding:8px 16px;gap:8px;}
body[data-button-kit='editorial-index-num'] ${btnSelectors}::before{content:'';display:inline-block;inline-size:14px;block-size:1.5px;border-radius:999px;background:var(--psb-accent);opacity:0.82;flex-shrink:0;transition:inline-size 260ms var(--psb-ease-editorial),opacity 180ms ease;pointer-events:none;}
body[data-button-kit='editorial-index-num'] ${btnSelectors}:hover,
body[data-button-kit='editorial-index-num'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 10%,transparent);}
body[data-button-kit='editorial-index-num'] ${btnSelectors}:hover::before,
body[data-button-kit='editorial-index-num'] ${btnSelectors}:focus-visible::before{inline-size:26px;opacity:1;}

/* 21. ribbon-fold-corner (Folded-Corner Print Tab) */
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}{border:0;border-radius:0;background:transparent;color:var(--psb-ink);padding:8px 20px 8px 16px;}
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}::before{content:'';position:absolute;inset:0;z-index:-2;border:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);background:var(--psb-btn-surface);clip-path:polygon(0 0,calc(100% - 11px) 0,100% 11px,100% 100%,0 100%);pointer-events:none;transition:clip-path 220ms var(--psb-ease-editorial),border-color 200ms ease,background-color 200ms ease;}
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}::after{content:'';position:absolute;inset-block-start:0;inset-inline-end:0;inline-size:11px;block-size:11px;z-index:-1;border-inline-start:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);border-block-end:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);background:linear-gradient(225deg,transparent 48%,color-mix(in srgb,var(--psb-ink) 40%,transparent) 49% 53%,color-mix(in srgb,var(--psb-ink) 20%,var(--psb-bg-alt)) 54%);pointer-events:none;transition:inline-size 220ms var(--psb-ease-editorial),block-size 220ms var(--psb-ease-editorial),border-color 200ms ease;}
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:hover,
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:focus-visible{transform:translateY(-1px);}
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:hover::before,
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:focus-visible::before{border-color:var(--psb-accent);background:var(--psb-btn-surface-hover);clip-path:polygon(0 0,calc(100% - 6px) 0,100% 6px,100% 100%,0 100%);}
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:hover::after,
body[data-button-kit='ribbon-fold-corner'] ${btnSelectors}:focus-visible::after{inline-size:6px;block-size:6px;border-color:var(--psb-accent);}

/* 22. vertical-spine-pair (Twin Vertical-Spine Brackets) */
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}{border:0;border-radius:0;background:color-mix(in srgb,var(--psb-ink) 5%,transparent);color:var(--psb-ink);padding:8px 20px;letter-spacing:0.06em;}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}::before,
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}::after{content:'';position:absolute;inset-block:0;inline-size:1.5px;background:color-mix(in srgb,var(--psb-ink) 58%,transparent);pointer-events:none;transition:transform 220ms var(--psb-ease-editorial),inline-size 200ms ease,background-color 200ms ease;}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}::before{inset-inline-start:0;}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}::after{inset-inline-end:0;}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:hover,
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 11%,transparent);}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:hover::before,
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:focus-visible::before{inline-size:2.5px;background:var(--psb-accent);transform:translateX(-2px);}
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:hover::after,
body[data-button-kit='vertical-spine-pair'] ${btnSelectors}:focus-visible::after{inline-size:2.5px;background:var(--psb-accent);transform:translateX(2px);}

/* 23. frosted-ink-badge (Solid Inverted Monolith Button) */
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}{border-radius:6px;border:1px solid var(--psb-ink);background:var(--psb-ink);color:var(--psb-bg);font-weight:500;padding:8px 19px;box-shadow:0 2px 8px color-mix(in srgb,var(--psb-ink) 14%,transparent);}
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}::before{content:'';position:absolute;inset:3px;border-radius:3.5px;border:1px solid color-mix(in srgb,var(--psb-bg) 56%,transparent);opacity:0;pointer-events:none;transition:opacity 200ms ease,inset 200ms var(--psb-ease-editorial);}
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}:hover,
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}:focus-visible{box-shadow:0 4px 16px color-mix(in srgb,var(--psb-ink) 22%,transparent);}
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}:hover::before,
body[data-button-kit='frosted-ink-badge'] ${btnSelectors}:focus-visible::before{opacity:1;}

/* 24. museum-plinth-elevated (Elevated Museum Plinth) */
body[data-button-kit='museum-plinth-elevated'] ${btnSelectors}{border:0;border-radius:8px;background:var(--psb-btn-surface);box-shadow:var(--psb-btn-shadow-sm),inset 0 1px 0 var(--psb-btn-hi);color:var(--psb-ink);padding:9px 20px;}
body[data-button-kit='museum-plinth-elevated'] ${btnSelectors}:hover,
body[data-button-kit='museum-plinth-elevated'] ${btnSelectors}:focus-visible{background:var(--psb-btn-surface-hover);box-shadow:var(--psb-btn-shadow-lg),inset 0 1px 0 var(--psb-btn-hi);transform:translateY(-2px);}
body[data-button-kit='museum-plinth-elevated'] ${btnSelectors}:active{transform:translateY(0.5px);}

/* 25. corner-reticle-marks (Darkroom Crop-Mark Corners) */
body[data-button-kit='corner-reticle-marks'] ${btnSelectors}{--psb-reticle:color-mix(in srgb,var(--psb-ink) 66%,transparent);border:0;border-radius:0;background-color:color-mix(in srgb,var(--psb-ink) 4.5%,transparent);background-image:linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle)),linear-gradient(var(--psb-reticle),var(--psb-reticle));background-position:left top,left top,right top,right top,left bottom,left bottom,right bottom,right bottom;background-size:8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px,8px 1.5px,1.5px 8px;background-repeat:no-repeat;color:var(--psb-ink);padding:9px 20px;letter-spacing:0.06em;transition:background-color 200ms ease,background-size 240ms var(--psb-ease-editorial),transform 180ms ease;}
body[data-button-kit='corner-reticle-marks'] ${btnSelectors}:hover,
body[data-button-kit='corner-reticle-marks'] ${btnSelectors}:focus-visible{--psb-reticle:var(--psb-accent);background-color:color-mix(in srgb,var(--psb-ink) 11%,transparent);background-size:14px 1.5px,1.5px 14px,14px 1.5px,1.5px 14px,14px 1.5px,1.5px 14px,14px 1.5px,1.5px 14px;transform:translateY(-1.5px);}

/* 26. twin-notch-ticket (Museum Admission Ticket Notch) */
body[data-button-kit='twin-notch-ticket'] ${btnSelectors}{--psb-rim:color-mix(in srgb,var(--psb-ink) 34%,transparent);border:0;border-radius:3px;background-color:var(--psb-btn-surface);background-image:radial-gradient(circle at 0 50%,transparent 0 4.4px,var(--psb-rim) 4.6px,var(--psb-rim) 5.6px,transparent 5.9px),radial-gradient(circle at 100% 50%,transparent 0 4.4px,var(--psb-rim) 4.6px,var(--psb-rim) 5.6px,transparent 5.9px);background-repeat:no-repeat;box-shadow:inset 0 0 0 1px var(--psb-rim);-webkit-mask-image:radial-gradient(circle at 0 50%,transparent 0 4.3px,#000 4.7px),radial-gradient(circle at 100% 50%,transparent 0 4.3px,#000 4.7px);-webkit-mask-composite:source-in;mask-image:radial-gradient(circle at 0 50%,transparent 0 4.3px,#000 4.7px),radial-gradient(circle at 100% 50%,transparent 0 4.3px,#000 4.7px);mask-composite:intersect;filter:drop-shadow(0 1px 2px var(--psb-btn-drop));color:var(--psb-ink);padding:8px 22px;}
body[data-button-kit='twin-notch-ticket'] ${btnSelectors}:hover,
body[data-button-kit='twin-notch-ticket'] ${btnSelectors}:focus-visible{--psb-rim:var(--psb-accent);background-color:var(--psb-btn-surface-hover);box-shadow:inset 0 0 0 1px var(--psb-accent);filter:drop-shadow(0 5px 12px var(--psb-btn-drop));transform:translateY(-1.5px);}
body[data-button-kit='twin-notch-ticket'] ${btnSelectors}:focus-visible{box-shadow:inset 0 0 0 2px var(--psb-accent);}

/* 27. split-curtain-lift (Developer-Dip Rise Frame) */
body[data-button-kit='split-curtain-lift'] ${btnSelectors}{border-radius:0;border:2px solid color-mix(in srgb,var(--psb-ink) 80%,transparent);background:color-mix(in srgb,var(--psb-ink) 3%,transparent);box-shadow:inset 0 -2px 0 color-mix(in srgb,var(--psb-ink) 22%,transparent);color:var(--psb-ink);font-weight:500;padding:8px 20px;letter-spacing:0.06em;overflow:hidden;}
body[data-button-kit='split-curtain-lift'] ${btnSelectors}::before{content:'';position:absolute;inset:0;z-index:-1;background:var(--psb-accent);transform-origin:bottom center;transform:scaleY(0);transition:transform 240ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='split-curtain-lift'] ${btnSelectors}:hover,
body[data-button-kit='split-curtain-lift'] ${btnSelectors}:focus-visible{border-color:var(--psb-accent);box-shadow:none;color:var(--psb-accent-ink);}
body[data-button-kit='split-curtain-lift'] ${btnSelectors}:hover::before,
body[data-button-kit='split-curtain-lift'] ${btnSelectors}:focus-visible::before{transform:scaleY(1);}

/* 28. hairline-pill-notch (Recessed Groove Capsule) */
body[data-button-kit='hairline-pill-notch'] ${btnSelectors}{border-radius:999px;border:1px solid color-mix(in srgb,var(--psb-ink) 30%,transparent);background:linear-gradient(180deg,color-mix(in srgb,var(--psb-ink) 10%,var(--psb-bg-alt)),color-mix(in srgb,var(--psb-ink) 4%,var(--psb-bg-alt)));box-shadow:inset 0 1px 0 var(--psb-btn-hi),0 0 0 2.5px var(--psb-groove-gap),0 0 0 3.5px color-mix(in srgb,var(--psb-ink) 28%,transparent);color:var(--psb-ink);padding:8px 21px;}
body[data-button-kit='hairline-pill-notch'] ${btnSelectors}:hover,
body[data-button-kit='hairline-pill-notch'] ${btnSelectors}:focus-visible{border-color:var(--psb-ink);box-shadow:inset 0 1px 0 var(--psb-btn-hi),0 0 0 1.5px var(--psb-groove-gap),0 0 0 2.5px var(--psb-accent);}
body[data-button-kit='hairline-pill-notch'] ${btnSelectors}:focus-visible{outline-offset:5px;}

/* 29. diagonal-chevron-tab (Architectural Angled-Tail Tab) */
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}{border:0;border-radius:0;background:color-mix(in srgb,var(--psb-ink) 38%,transparent);clip-path:polygon(0 0,100% 0,100% calc(100% - 11px),calc(100% - 11px) 100%,0 100%);color:var(--psb-ink);padding:8px 22px 8px 20px;overflow:hidden;}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}::before{content:'';position:absolute;inset:1px;z-index:-2;clip-path:polygon(0 0,100% 0,100% calc(100% - 10.4px),calc(100% - 10.4px) 100%,0 100%);background:var(--psb-btn-surface);pointer-events:none;transition:background-color 200ms ease,inset 180ms ease;}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}::after{content:'';position:absolute;inset-block:0;inset-inline-start:0;inline-size:2.5px;z-index:-1;background:var(--psb-accent);pointer-events:none;transition:inline-size 220ms var(--psb-ease-editorial);}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:hover,
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:focus-visible{background:var(--psb-ink);transform:translateX(2px);}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:hover::before,
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:focus-visible::before{background:var(--psb-btn-surface-hover);}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:focus-visible::before{inset:2px;box-shadow:inset 0 0 0 1.5px var(--psb-accent);}
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:hover::after,
body[data-button-kit='diagonal-chevron-tab'] ${btnSelectors}:focus-visible::after{inline-size:4.5px;}

/* 30. dotted-stitch-folio (Stitched Bookbinding Button) */
body[data-button-kit='dotted-stitch-folio'] ${btnSelectors}{border-radius:3px;border:1px dashed color-mix(in srgb,var(--psb-ink) 50%,transparent);background:var(--psb-btn-surface);box-shadow:inset 0 1px 0 color-mix(in srgb,var(--psb-ink) 10%,transparent);color:var(--psb-ink);padding:8px 19px;}
body[data-button-kit='dotted-stitch-folio'] ${btnSelectors}:hover,
body[data-button-kit='dotted-stitch-folio'] ${btnSelectors}:focus-visible{border-style:solid;border-color:var(--psb-accent);background:var(--psb-btn-surface-hover);box-shadow:var(--psb-btn-shadow-sm);transform:translateY(-1px);}

/* 31. sliding-pill-shutter (Oblique Shutter-Fill Pill) */
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}{border-radius:10px;border:1.25px solid color-mix(in srgb,var(--psb-ink) 44%,transparent);background:color-mix(in srgb,var(--psb-ink) 4%,transparent);color:var(--psb-ink);padding:8px 20px;overflow:hidden;}
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}::before{content:'';position:absolute;inset-block:-24%;inset-inline:-18%;z-index:-1;background:var(--psb-accent);transform:skewX(-14deg) translateX(-115%);transition:transform 320ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}:hover,
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}:focus-visible{border-color:var(--psb-accent);color:var(--psb-accent-ink);}
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}:hover::before,
body[data-button-kit='sliding-pill-shutter'] ${btnSelectors}:focus-visible::before{transform:skewX(-14deg) translateX(0);}

/* 32. underline-orbit-dot (Floating Orbit-Dot Rail) */
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}{border:0;border-radius:999px;background:color-mix(in srgb,var(--psb-ink) 3%,transparent);color:var(--psb-ink);padding:8px 22px 9px 15px;}
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}::before{content:'';position:absolute;inset-inline:14px 20px;inset-block-end:4px;block-size:1px;border-radius:999px;background:color-mix(in srgb,var(--psb-ink) 42%,transparent);pointer-events:none;transition:background-color 200ms ease,inset-inline 240ms var(--psb-ease-editorial);}
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}::after{content:'';position:absolute;inset-inline-end:9px;inset-block-end:2px;inline-size:5px;block-size:5px;border-radius:999px;background:var(--psb-accent);pointer-events:none;transition:transform 240ms var(--psb-ease-editorial),box-shadow 220ms ease;}
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:hover,
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 10%,transparent);}
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:hover::before,
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:focus-visible::before{inset-inline:12px 19px;background:var(--psb-ink);}
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:hover::after,
body[data-button-kit='underline-orbit-dot'] ${btnSelectors}:focus-visible::after{transform:translateX(3px) scale(1.38);box-shadow:0 0 0 3px color-mix(in srgb,var(--psb-accent) 24%,transparent);}

/* 33. slash-index-tab (Oblique Slash Index) */
body[data-button-kit='slash-index-tab'] ${btnSelectors}{border:0;border-radius:0;background:transparent;color:var(--psb-ink);padding:8px 18px;gap:9px;}
body[data-button-kit='slash-index-tab'] ${btnSelectors}::before{content:'';display:inline-block;inline-size:2px;block-size:1.05em;background:var(--psb-accent);transform:skewX(-18deg);flex-shrink:0;transition:transform 220ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='slash-index-tab'] ${btnSelectors}::after{content:'';position:absolute;inset:0;z-index:-1;background:color-mix(in srgb,var(--psb-ink) 10%,transparent);opacity:0;transform:skewX(-18deg) scaleX(0.92);transition:opacity 200ms ease,transform 240ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='slash-index-tab'] ${btnSelectors}:hover::before,
body[data-button-kit='slash-index-tab'] ${btnSelectors}:focus-visible::before{transform:skewX(-18deg) scaleY(1.14);}
body[data-button-kit='slash-index-tab'] ${btnSelectors}:hover::after,
body[data-button-kit='slash-index-tab'] ${btnSelectors}:focus-visible::after{opacity:1;transform:skewX(-18deg) scaleX(1);}

/* 34. contact-slip (Editorial Slip-Tab Foil) */
body[data-button-kit='contact-slip'] ${btnSelectors}{border-radius:0;border:1px solid color-mix(in srgb,var(--psb-ink) 32%,transparent);border-inline-start:3px solid var(--psb-ink);background:color-mix(in srgb,var(--psb-ink) 5%,transparent);color:var(--psb-ink);padding:8px 18px;overflow:clip;letter-spacing:0.05em;}
body[data-button-kit='contact-slip'] ${btnSelectors}::before{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(112deg,color-mix(in srgb,var(--psb-ink) 14%,transparent) 0%,color-mix(in srgb,var(--psb-ink) 5%,transparent) 62%,transparent 100%);transform:scaleX(0);transform-origin:left center;transition:transform 260ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='contact-slip'] ${btnSelectors}:hover,
body[data-button-kit='contact-slip'] ${btnSelectors}:focus-visible{border-color:var(--psb-ink);border-inline-start-color:var(--psb-accent);box-shadow:inset 3px 0 0 color-mix(in srgb,var(--psb-accent) 36%,transparent);transform:translateY(-1px);}
body[data-button-kit='contact-slip'] ${btnSelectors}:hover::before,
body[data-button-kit='contact-slip'] ${btnSelectors}:focus-visible::before{transform:scaleX(1);}

/* 35. aperture-bezel (Precision Aperture Bezel) */
body[data-button-kit='aperture-bezel'] ${btnSelectors}{border-radius:3px;border:1px solid color-mix(in srgb,var(--psb-ink) 34%,transparent);background:color-mix(in srgb,var(--psb-ink) 5%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--psb-ink) 14%,transparent);color:var(--psb-ink);padding:8px 19px;letter-spacing:0.05em;}
body[data-button-kit='aperture-bezel'] ${btnSelectors}::before{content:'';position:absolute;inset:2.5px;border-radius:1.5px;border:1px solid color-mix(in srgb,var(--psb-ink) 20%,transparent);pointer-events:none;transition:inset 220ms var(--psb-ease-editorial),border-color 200ms ease;}
body[data-button-kit='aperture-bezel'] ${btnSelectors}:hover,
body[data-button-kit='aperture-bezel'] ${btnSelectors}:focus-visible{border-color:var(--psb-ink);background:color-mix(in srgb,var(--psb-ink) 10%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--psb-ink) 40%,transparent);}
body[data-button-kit='aperture-bezel'] ${btnSelectors}:hover::before,
body[data-button-kit='aperture-bezel'] ${btnSelectors}:focus-visible::before{inset:3.5px;border-color:var(--psb-accent);}

/* 36. sm-kit-01 (Soft-Minimal Hairline Flat) */
body[data-button-kit='sm-kit-01'] ${btnSelectors}{border-radius:var(--psb-radius-btn);border:1px solid var(--psb-line);background:transparent;color:var(--psb-ink);padding:7px 14px;font-weight:500;}
body[data-button-kit='sm-kit-01'] ${btnSelectors}:hover,
body[data-button-kit='sm-kit-01'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 7%,transparent);border-color:color-mix(in srgb,var(--psb-ink) 32%,transparent);}
body[data-button-kit='sm-kit-01'] ${btnSelectors}:active{transform:scale(0.97);}

/* 37. sm-kit-02 (Soft-Minimal Concentric Track) */
body[data-button-kit='sm-kit-02'] ${btnSelectors}{border-radius:10px;border:1px solid var(--psb-line);background:var(--psb-bg-alt);box-shadow:inset 0 0 0 3px var(--psb-bg-alt),inset 0 0 0 4px color-mix(in srgb,var(--psb-ink) 14%,transparent);color:var(--psb-ink);padding:8px 16px;font-weight:500;}
body[data-button-kit='sm-kit-02'] ${btnSelectors}:hover,
body[data-button-kit='sm-kit-02'] ${btnSelectors}:focus-visible{background:var(--psb-accent);border-color:var(--psb-accent);box-shadow:inset 0 0 0 3px var(--psb-bg-alt);color:var(--psb-accent-ink);}
body[data-button-kit='sm-kit-02'] ${btnSelectors}:active{transform:scale(0.97);}

/* 38. sm-kit-03 (Soft-Minimal Minimal Filter Pills) */
body[data-button-kit='sm-kit-03'] ${btnSelectors}{border-radius:999px;border:1px solid var(--psb-line);background:transparent;color:var(--psb-muted);padding:7px 16px;font-weight:500;}
body[data-button-kit='sm-kit-03'] ${btnSelectors}:hover,
body[data-button-kit='sm-kit-03'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 8%,transparent);border-color:color-mix(in srgb,var(--psb-ink) 34%,transparent);color:var(--psb-ink);}
body[data-button-kit='sm-kit-03'] ${btnSelectors}:active{transform:scale(0.97);}

/* 39. sm-kit-04 (Soft-Minimal Subtle Bottom Rail) */
body[data-button-kit='sm-kit-04'] ${btnSelectors}{border:0;border-bottom:1px solid color-mix(in srgb,var(--psb-ink) 26%,transparent);border-radius:0;background:var(--psb-bg-alt);color:var(--psb-ink);padding:7px 13px;font-weight:500;}
body[data-button-kit='sm-kit-04'] ${btnSelectors}::after{content:'';position:absolute;inset-inline:0;inset-block-end:-1px;block-size:2px;background:var(--psb-ink);transform:scaleX(0);transform-origin:left center;transition:transform 220ms var(--psb-ease-editorial);pointer-events:none;}
body[data-button-kit='sm-kit-04'] ${btnSelectors}:hover,
body[data-button-kit='sm-kit-04'] ${btnSelectors}:focus-visible{background:color-mix(in srgb,var(--psb-ink) 8%,var(--psb-bg-alt));}
body[data-button-kit='sm-kit-04'] ${btnSelectors}:hover::after,
body[data-button-kit='sm-kit-04'] ${btnSelectors}:focus-visible::after{transform:scaleX(1);}
body[data-button-kit='sm-kit-04'] ${btnSelectors}:active{transform:scale(0.97);}

/* 40. sm-kit-05 (Soft-Minimal Ink Solid Action) */
body[data-button-kit='sm-kit-05'] ${btnSelectors}{border-radius:var(--psb-radius-btn);border:1px solid var(--psb-accent);background:var(--psb-accent);color:var(--psb-accent-ink);padding:8px 16px;font-weight:500;}
body[data-button-kit='sm-kit-05'] ${btnSelectors}:hover,
body[data-button-kit='sm-kit-05'] ${btnSelectors}:focus-visible{opacity:0.88;}
body[data-button-kit='sm-kit-05'] ${btnSelectors}:active{transform:scale(0.97);}

/* Whole-block clickable hitarea */
.psb-block-hitarea{position:absolute;inset:0;z-index:2;min-width:44px;min-height:44px;display:block;text-decoration:none;color:transparent;background:transparent;}
.psb-block-hitarea:focus-visible{outline:2px solid var(--psb-accent);outline-offset:-2px;}
@media(hover:hover){section[data-click-action='link']:hover{background:color-mix(in srgb,var(--psb-accent) 4%,transparent);}}

/* 32 refined headerPreset lockup system (adapted from 4388 core-titles.css) */
.psb-lockup{position:relative;box-sizing:border-box;padding:24px 36px 14px;display:flex;flex-direction:column;gap:8px;color:var(--psb-ink);}
.psb-lockup:empty,.psb-lockup:not(:has(.psb-lk-title,.psb-lk-kicker,.psb-lk-sub,.psb-lk-num,.psb-lk-meta)){display:none;padding:0;margin:0;}
.psb-lk-kicker{font-family:var(--psb-font-mono);font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:var(--psb-accent);}
.psb-lk-title{margin:0;font-family:var(--psb-font-display);font-size:clamp(1.25rem,3vw,calc(2.1rem * var(--psb-scale-mul)));line-height:1.12;text-wrap:balance;word-break:break-word;color:var(--psb-ink);}
.psb-lk-sub{margin:0;font-size:13.5px;line-height:1.72;color:var(--psb-muted);max-width:56ch;text-wrap:pretty;}
.psb-lk-num{font-family:var(--psb-font-mono);font-size:12px;color:var(--psb-accent);letter-spacing:0.1em;font-variant-numeric:tabular-nums;}
.psb-lk-meta{font-family:var(--psb-font-mono);font-size:11.5px;letter-spacing:0.12em;color:var(--psb-muted);font-variant-numeric:tabular-nums;}

/* minimal (6) */
.psb-lockup--light-subtitle-clean{gap:4px;padding-block:16px 10px;}
.psb-lockup--light-subtitle-clean .psb-lk-title{font-size:calc(16px * var(--psb-scale-mul));font-weight:500;letter-spacing:0.01em;}
.psb-lockup--light-section-tag{flex-direction:row;flex-wrap:wrap;align-items:center;gap:10px;padding-block:14px 10px;}
.psb-lockup--light-section-tag::before{content:'';inline-size:24px;block-size:1px;background:var(--psb-accent);flex-shrink:0;}
.psb-lockup--light-section-tag .psb-lk-title{font-size:calc(14px * var(--psb-scale-mul));letter-spacing:0.08em;font-weight:500;}
.psb-lockup--light-micro-footnote{flex-direction:row;flex-wrap:wrap;align-items:baseline;gap:10px;padding-block:10px;border-top:1px solid var(--psb-line);}
.psb-lockup--light-micro-footnote .psb-lk-title{font-size:12px;font-family:var(--psb-font-mono);color:var(--psb-muted);font-weight:400;letter-spacing:0.06em;}
.psb-lockup--lockup-minimal-stair{align-items:stretch;gap:10px;}
.psb-lockup--lockup-minimal-stair .psb-lk-num{align-self:flex-start;padding:2px 7px;border:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);color:var(--psb-ink);}
.psb-lockup--lockup-minimal-stair .psb-lk-title{position:relative;padding-inline-start:clamp(1.35rem,5vw,4rem);font-weight:500;}
.psb-lockup--lockup-minimal-stair .psb-lk-title::before{content:'';position:absolute;inset-inline-start:0;inset-block-start:0.56em;inline-size:calc(clamp(1.35rem,5vw,4rem) - 0.6rem);block-size:1px;background:var(--psb-accent);}
.psb-lockup--lockup-minimal-stair .psb-lk-sub{margin-inline-start:clamp(2.4rem,9vw,7.2rem);padding-block-start:10px;border-top:1px solid var(--psb-line);}
.psb-lockup--lockup-minimal-stair .psb-lk-meta{margin-inline-start:clamp(2.4rem,9vw,7.2rem);}
.psb-lockup--lockup-capsule-horizon{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:10px 12px;}
.psb-lockup--lockup-capsule-horizon .psb-lk-num{grid-row:1;padding:3px 10px;border-radius:999px;border:1px solid color-mix(in srgb,var(--psb-ink) 30%,transparent);background:var(--psb-bg-alt);color:var(--psb-ink);font-weight:600;}
.psb-lockup--lockup-capsule-horizon .psb-lk-kicker{grid-row:1;padding:3px 11px;border-radius:999px;border:1px solid var(--psb-accent);justify-self:start;}
.psb-lockup--lockup-capsule-horizon .psb-lk-meta{grid-column:3;grid-row:1;justify-self:end;}
.psb-lockup--lockup-capsule-horizon .psb-lk-title{grid-column:1 / -1;grid-row:2;padding-top:12px;border-top:1px solid var(--psb-line);}
.psb-lockup--lockup-capsule-horizon .psb-lk-sub{grid-column:1 / -1;grid-row:3;}
.psb-lockup--lockup-baseline{flex-direction:row;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:8px 18px;border-bottom:1px solid var(--psb-line);padding-bottom:16px;}

/* editorial (11) */
.psb-lockup--lockup-editorial{border-top:1px solid var(--psb-line);padding-top:22px;gap:8px;}
.psb-lockup--lockup-stagger{gap:10px;}
.psb-lockup--lockup-stagger .psb-lk-title{padding-inline-start:clamp(8px,2.2vw,28px);}
.psb-lockup--lockup-stagger .psb-lk-sub{padding-inline-start:clamp(20px,5vw,60px);}
.psb-lockup--lockup-split{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:10px 28px;align-items:end;border-top:1px solid var(--psb-line);padding-top:20px;}
.psb-lockup--lockup-split .psb-lk-kicker,.psb-lockup--lockup-split .psb-lk-num{grid-column:1;}
.psb-lockup--lockup-split .psb-lk-title{grid-column:1;}
.psb-lockup--lockup-split .psb-lk-sub,.psb-lockup--lockup-split .psb-lk-meta{grid-column:2;padding-inline-start:18px;border-inline-start:1px solid var(--psb-line);}
.psb-lockup--lockup-watermark{overflow:hidden;padding-block:28px 18px;}
.psb-lockup--lockup-watermark .psb-lk-num{position:absolute;inset-inline-end:28px;inset-block-start:2px;font-size:clamp(3.6rem,8.5vw,6.4rem);font-weight:700;line-height:0.9;opacity:0.12;pointer-events:none;user-select:none;}
.psb-lockup--lockup-index-rail{margin-inline-start:36px;padding-inline-start:clamp(16px,2.4vw,28px);padding-block:8px 12px;border-inline-start:2px solid var(--psb-ink);gap:10px;}
.psb-lockup--lockup-index-rail .psb-lk-num{align-self:flex-start;padding:3px 7px;background:var(--psb-ink);color:var(--psb-bg);font-weight:600;line-height:1;}
.psb-lockup--lockup-index-rail .psb-lk-title{padding-bottom:10px;border-bottom:1px solid var(--psb-line);background-image:linear-gradient(90deg,var(--psb-ink) 0 18%,transparent 18%);background-size:100% 2px;background-position:0 100%;background-repeat:no-repeat;}
.psb-lockup--lockup-monograph-folio{align-items:center;text-align:center;border-top:1px solid var(--psb-line);padding-block:28px 18px;gap:10px;}
.psb-lockup--lockup-monograph-folio .psb-lk-kicker{display:inline-flex;align-items:center;gap:10px;}
.psb-lockup--lockup-monograph-folio .psb-lk-kicker::before,
.psb-lockup--lockup-monograph-folio .psb-lk-kicker::after{content:'';inline-size:clamp(16px,3vw,36px);block-size:1px;background:var(--psb-line);}
.psb-lockup--lockup-monograph-folio .psb-lk-title{font-family:var(--psb-font-display);font-weight:400;letter-spacing:0.08em;}
.psb-lockup--lockup-monograph-folio .psb-lk-sub{margin-inline:auto;max-width:38ch;padding-top:10px;border-top:1px solid var(--psb-accent);}
.psb-lockup--lockup-catalog-band{display:grid;grid-template-columns:clamp(7.5rem,22%,13rem) minmax(0,1fr);gap:6px clamp(18px,3vw,34px);align-items:start;background:var(--psb-bg-alt);border-top:2px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);padding-block:20px;}
.psb-lockup--lockup-catalog-band .psb-lk-num{grid-column:1;grid-row:1;font-size:clamp(2rem,1.4rem + 2vw,3.1rem);font-weight:600;line-height:0.95;letter-spacing:-0.04em;color:var(--psb-ink);padding-inline-end:16px;border-inline-end:1px solid var(--psb-line);}
.psb-lockup--lockup-catalog-band .psb-lk-kicker{grid-column:1;grid-row:2;padding-inline-end:16px;border-inline-end:1px solid var(--psb-line);}
.psb-lockup--lockup-catalog-band .psb-lk-title{grid-column:2;grid-row:1;}
.psb-lockup--lockup-catalog-band .psb-lk-sub{grid-column:2;grid-row:2;padding-top:8px;border-top:1px solid var(--psb-line);}
.psb-lockup--lockup-catalog-band .psb-lk-meta{grid-column:2;grid-row:3;}
.psb-lockup--lockup-gallery-plinth{display:grid;grid-template-columns:minmax(0,62fr) minmax(0,38fr);gap:10px clamp(18px,3vw,36px);border-top:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);border-bottom:2px solid var(--psb-accent);padding-block:18px 16px;}
.psb-lockup--lockup-gallery-plinth .psb-lk-kicker{grid-column:1;grid-row:1;padding-bottom:10px;border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-gallery-plinth .psb-lk-num{grid-column:2;grid-row:1;justify-self:end;align-self:start;padding:2px 8px;border:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);background:var(--psb-bg-alt);color:var(--psb-ink);}
.psb-lockup--lockup-gallery-plinth .psb-lk-title{grid-column:1;grid-row:2 / span 2;}
.psb-lockup--lockup-gallery-plinth .psb-lk-sub{grid-column:2;grid-row:2;padding-inline-start:18px;border-inline-start:1px solid color-mix(in srgb,var(--psb-ink) 26%,transparent);}
.psb-lockup--lockup-gallery-plinth .psb-lk-meta{grid-column:2;grid-row:3;justify-self:end;}
.psb-lockup--lockup-cinema-credit{align-items:center;text-align:center;padding-block:30px 22px;gap:12px;}
.psb-lockup--lockup-cinema-credit .psb-lk-num{display:inline-flex;align-items:center;gap:10px;letter-spacing:0.26em;color:var(--psb-muted);}
.psb-lockup--lockup-cinema-credit .psb-lk-num::before,
.psb-lockup--lockup-cinema-credit .psb-lk-num::after{content:'';inline-size:3px;block-size:3px;border-radius:999px;background:var(--psb-accent);}
.psb-lockup--lockup-cinema-credit .psb-lk-kicker{letter-spacing:0.26em;}
.psb-lockup--lockup-cinema-credit .psb-lk-title{text-transform:uppercase;letter-spacing:0.1em;}
.psb-lockup--lockup-cinema-credit .psb-lk-meta{padding:4px 0;border-block:1px solid color-mix(in srgb,var(--psb-ink) 26%,transparent);letter-spacing:0.2em;text-transform:uppercase;}
.psb-lockup--lockup-asymmetric-folio{display:grid;grid-template-columns:minmax(5.5rem,24%) minmax(0,1fr);gap:8px clamp(18px,3.2vw,40px);align-items:start;}
.psb-lockup--lockup-asymmetric-folio .psb-lk-num{grid-column:1;grid-row:1;font-size:clamp(2.2rem,4vw,3.6rem);font-weight:300;line-height:0.92;letter-spacing:-0.03em;color:color-mix(in srgb,var(--psb-ink) 74%,var(--psb-muted));}
.psb-lockup--lockup-asymmetric-folio .psb-lk-kicker{grid-column:1;grid-row:2;}
.psb-lockup--lockup-asymmetric-folio .psb-lk-title{grid-column:2;grid-row:1;padding-top:6px;font-weight:400;}
.psb-lockup--lockup-asymmetric-folio .psb-lk-sub{grid-column:2;grid-row:2;padding-top:12px;border-top:1px solid var(--psb-accent);}
.psb-lockup--lockup-asymmetric-folio .psb-lk-meta{grid-column:2;grid-row:3;}
.psb-lockup--lockup-editorial-mast{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0;align-items:stretch;}
.psb-lockup--lockup-editorial-mast .psb-lk-title{grid-column:1 / -1;grid-row:1;font-size:clamp(2rem,1.2rem + 3.4vw,calc(4.1rem * var(--psb-scale-mul)));font-weight:600;letter-spacing:-0.02em;padding-bottom:16px;}
.psb-lockup--lockup-editorial-mast .psb-lk-num{grid-column:1;grid-row:2;display:inline-flex;align-items:center;padding:10px 14px 10px 0;border-top:2px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);border-inline-end:1px solid var(--psb-line);color:var(--psb-ink);font-weight:600;}
.psb-lockup--lockup-editorial-mast .psb-lk-kicker{grid-column:1;grid-row:3;padding:6px 14px 0 0;letter-spacing:0.2em;}
.psb-lockup--lockup-editorial-mast .psb-lk-sub{grid-column:2;grid-row:2;max-width:none;padding:10px 18px;border-top:2px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-editorial-mast .psb-lk-meta{grid-column:3;grid-row:2;display:inline-flex;align-items:center;padding:10px 0 10px 16px;border-top:2px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);border-inline-start:1px solid var(--psb-line);white-space:nowrap;}

/* poster (12) */
.psb-lockup--lockup-duotone-stroke{overflow:hidden;gap:10px;}
.psb-lockup--lockup-duotone-stroke .psb-lk-num{position:absolute;inset-inline-end:36px;inset-block-start:6px;font-size:clamp(3.6rem,7vw,6.2rem);font-weight:700;line-height:0.86;color:transparent;-webkit-text-stroke:1.25px color-mix(in srgb,var(--psb-ink) 24%,transparent);pointer-events:none;}
.psb-lockup--lockup-duotone-stroke .psb-lk-title{font-weight:800;font-size:clamp(1.85rem,4.5vw,calc(3.4rem * var(--psb-scale-mul)));-webkit-text-stroke:1.25px var(--psb-ink);color:transparent;letter-spacing:0.03em;}
.psb-lockup--lockup-duotone-stroke .psb-lk-meta{align-self:flex-end;padding-bottom:3px;border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-superscript-index{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:10px;row-gap:6px;align-items:start;}
.psb-lockup--lockup-superscript-index .psb-lk-kicker{grid-column:2;grid-row:1;}
.psb-lockup--lockup-superscript-index .psb-lk-num{grid-column:1;grid-row:2;font-size:11.5px;color:var(--psb-muted);transform:translateY(-0.15em);}
.psb-lockup--lockup-superscript-index .psb-lk-num::before{content:'(';opacity:0.65;}
.psb-lockup--lockup-superscript-index .psb-lk-num::after{content:')';opacity:0.65;}
.psb-lockup--lockup-superscript-index .psb-lk-title{grid-column:2;grid-row:2;}
.psb-lockup--lockup-superscript-index .psb-lk-meta{grid-column:2;grid-row:3;}
.psb-lockup--lockup-superscript-index .psb-lk-meta::before{content:'/ ';color:var(--psb-accent);}
.psb-lockup--lockup-superscript-index .psb-lk-sub{grid-column:2;grid-row:4;margin-inline-start:clamp(1.6rem,6vw,5.5rem);padding-top:4px;}
.psb-lockup--lockup-diagonal-balance{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,0.95fr);gap:10px 24px;align-items:end;}
.psb-lockup--lockup-diagonal-balance .psb-lk-num,.psb-lockup--lockup-diagonal-balance .psb-lk-kicker{grid-column:1;grid-row:1;justify-self:start;}
.psb-lockup--lockup-diagonal-balance .psb-lk-meta{grid-column:2;grid-row:1;justify-self:end;text-align:end;}
.psb-lockup--lockup-diagonal-balance .psb-lk-title{grid-column:1 / -1;grid-row:2;padding-bottom:14px;border-bottom:1px solid var(--psb-line);background-image:linear-gradient(to bottom right,transparent calc(50% - 0.8px),var(--psb-accent) 50%,transparent calc(50% + 0.8px));background-size:16px 16px;background-position:50% 100%;background-repeat:no-repeat;}
.psb-lockup--lockup-diagonal-balance .psb-lk-sub{grid-column:2;grid-row:3;justify-self:end;text-align:end;}
.psb-lockup--lockup-band-backdrop{border-top:3px solid var(--psb-ink);background:linear-gradient(180deg,color-mix(in srgb,var(--psb-ink) 7%,transparent) 0 42px,transparent 42px);padding-top:10px;gap:14px;}
.psb-lockup--lockup-band-backdrop .psb-lk-num{align-self:flex-start;padding:5px 10px;background:var(--psb-ink);color:var(--psb-bg);font-weight:700;}
.psb-lockup--lockup-band-backdrop .psb-lk-meta{align-self:flex-end;padding:3px 9px;background:color-mix(in srgb,var(--psb-ink) 7%,transparent);}
.psb-lockup--lockup-giant-scale-clash{gap:16px;}
.psb-lockup--lockup-giant-scale-clash .psb-lk-title{font-size:clamp(2.1rem,6vw,calc(4.4rem * var(--psb-scale-mul)));font-weight:700;line-height:1.02;letter-spacing:-0.025em;}
.psb-lockup--lockup-giant-scale-clash .psb-lk-sub,.psb-lockup--lockup-giant-scale-clash .psb-lk-kicker,.psb-lockup--lockup-giant-scale-clash .psb-lk-meta{font-family:var(--psb-font-mono);font-size:11.5px;letter-spacing:0.18em;text-transform:uppercase;}
.psb-lockup--lockup-kinetic-cascade{overflow:hidden;gap:10px;}
.psb-lockup--lockup-kinetic-cascade .psb-lk-num{padding:2px 7px;border:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);align-self:flex-start;color:var(--psb-ink);}
.psb-lockup--lockup-kinetic-cascade .psb-lk-title{padding-inline-start:8%;}
.psb-lockup--lockup-kinetic-cascade .psb-lk-sub{margin-inline-start:18%;max-width:min(44ch,82%);}
.psb-lockup--lockup-kinetic-cascade .psb-lk-meta{align-self:flex-end;}
.psb-lockup--lockup-right-flush-monograph{align-items:flex-end;text-align:end;padding-inline-end:clamp(20px,2.8vw,36px);margin-inline-end:16px;border-inline-end:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);}
.psb-lockup--lockup-right-flush-monograph::after{content:'';position:absolute;inset-block-start:16px;inset-inline-end:-2px;inline-size:3px;block-size:34px;background:var(--psb-ink);pointer-events:none;}
.psb-lockup--lockup-right-flush-monograph .psb-lk-sub{text-align:end;padding-top:10px;border-top:1px solid color-mix(in srgb,var(--psb-ink) 32%,transparent);}
.psb-lockup--lockup-crosshair-folio{display:grid;grid-template-columns:clamp(8.5rem,27%,14.5rem) minmax(0,1fr);grid-template-rows:auto auto;gap:0;padding:12px 36px;}
.psb-lockup--lockup-crosshair-folio::after{content:'';position:absolute;inset-block-start:50%;inset-inline-start:calc(36px + clamp(8.5rem,27%,14.5rem));inline-size:6px;block-size:6px;transform:translate(-50%,-50%);background:var(--psb-ink);pointer-events:none;}
.psb-lockup--lockup-crosshair-folio .psb-lk-num{grid-column:1;grid-row:1;align-self:start;justify-self:end;text-align:end;font-size:clamp(1.4rem,2.4vw,2rem);font-weight:600;color:var(--psb-ink);padding:8px 18px 28px 0;inline-size:100%;box-sizing:border-box;border-inline-end:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);border-bottom:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);}
.psb-lockup--lockup-crosshair-folio .psb-lk-kicker{grid-column:1;grid-row:1;align-self:end;justify-self:end;text-align:end;padding:0 18px 10px 0;}
.psb-lockup--lockup-crosshair-folio .psb-lk-title{grid-column:2;grid-row:1;align-self:stretch;display:flex;align-items:flex-end;padding:8px 0 14px 22px;border-bottom:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);}
.psb-lockup--lockup-crosshair-folio .psb-lk-meta{grid-column:1;grid-row:2;justify-self:end;text-align:end;inline-size:100%;box-sizing:border-box;padding:14px 18px 6px 0;border-inline-end:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);}
.psb-lockup--lockup-crosshair-folio .psb-lk-sub{grid-column:2;grid-row:2;padding:14px 0 6px 22px;}
.psb-lockup--lockup-inverted-slab{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 16px;background:var(--psb-ink);color:var(--psb-bg);padding:26px 36px;}
.psb-lockup--lockup-inverted-slab .psb-lk-num{grid-column:1;grid-row:1;justify-self:start;padding:2px 8px;border:1px solid color-mix(in srgb,var(--psb-bg) 42%,transparent);color:var(--psb-bg);font-weight:600;}
.psb-lockup--lockup-inverted-slab .psb-lk-kicker{grid-column:1;grid-row:1;justify-self:start;padding-inline-start:48px;align-self:center;color:color-mix(in srgb,var(--psb-bg) 76%,transparent);}
.psb-lockup--lockup-inverted-slab .psb-lk-meta{grid-column:2;grid-row:1;align-self:center;color:color-mix(in srgb,var(--psb-bg) 72%,transparent);}
.psb-lockup--lockup-inverted-slab .psb-lk-title{grid-column:1 / -1;grid-row:2;color:var(--psb-bg);padding-top:14px;border-top:1px solid color-mix(in srgb,var(--psb-bg) 22%,transparent);}
.psb-lockup--lockup-inverted-slab .psb-lk-sub{grid-column:1 / -1;grid-row:3;color:color-mix(in srgb,var(--psb-bg) 80%,transparent);}
.psb-lockup--lockup-split-folio-serif{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 24px;align-items:end;}
.psb-lockup--lockup-split-folio-serif .psb-lk-kicker,.psb-lockup--lockup-split-folio-serif .psb-lk-num{grid-column:1;letter-spacing:0.2em;}
.psb-lockup--lockup-split-folio-serif .psb-lk-title{grid-column:1 / -1;font-family:Georgia,'Noto Serif SC','Songti SC',serif;font-weight:400;letter-spacing:0.04em;padding-bottom:12px;border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-split-folio-serif .psb-lk-sub{grid-column:1;font-family:Georgia,'Noto Serif SC',serif;}
.psb-lockup--lockup-split-folio-serif .psb-lk-meta{grid-column:2;justify-self:end;text-transform:uppercase;letter-spacing:0.18em;}
.psb-lockup--lockup-floating-index-tag{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:28px;row-gap:8px;align-items:center;}
.psb-lockup--lockup-floating-index-tag .psb-lk-num{grid-column:2;grid-row:1 / span 4;align-self:stretch;display:flex;align-items:center;padding-inline-start:26px;border-inline-start:1px solid var(--psb-line);font-size:clamp(3.2rem,5.5vw,5.8rem);font-weight:700;line-height:0.86;color:transparent;-webkit-text-stroke:1.35px color-mix(in srgb,var(--psb-ink) 42%,transparent);user-select:none;}
.psb-lockup--lockup-floating-index-tag .psb-lk-kicker,
.psb-lockup--lockup-floating-index-tag .psb-lk-title,
.psb-lockup--lockup-floating-index-tag .psb-lk-sub,
.psb-lockup--lockup-floating-index-tag .psb-lk-meta{grid-column:1;}
.psb-lockup--lockup-kunsthalle-poster{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:12px 16px;align-items:center;text-align:center;border-top:3px solid var(--psb-ink);border-bottom:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);background-image:linear-gradient(color-mix(in srgb,var(--psb-ink) 28%,transparent),color-mix(in srgb,var(--psb-ink) 28%,transparent));background-size:100% 1px;background-position:0 4px;background-repeat:no-repeat;padding-block:18px 22px;}
.psb-lockup--lockup-kunsthalle-poster .psb-lk-kicker{grid-column:1;grid-row:1;justify-self:start;text-align:start;}
.psb-lockup--lockup-kunsthalle-poster .psb-lk-num{grid-column:2;grid-row:1;justify-self:center;display:inline-grid;place-items:center;inline-size:34px;block-size:34px;border-radius:999px;border:1px solid var(--psb-ink);color:var(--psb-ink);font-weight:600;}
.psb-lockup--lockup-kunsthalle-poster .psb-lk-meta{grid-column:3;grid-row:1;justify-self:end;text-align:end;}
.psb-lockup--lockup-kunsthalle-poster .psb-lk-title{grid-column:1 / -1;grid-row:2;font-size:clamp(1.9rem,5vw,calc(3.8rem * var(--psb-scale-mul)));font-weight:700;letter-spacing:0.02em;padding-top:8px;}
.psb-lockup--lockup-kunsthalle-poster .psb-lk-sub{grid-column:1 / -1;grid-row:3;margin-inline:auto;max-width:46ch;}

/* catalog (3) */
.psb-lockup--lockup-ledger-sheet{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0;padding-block:12px 16px;}
.psb-lockup--lockup-ledger-sheet .psb-lk-num{grid-column:1;grid-row:1;padding:8px 14px 8px 0;border-top:1px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);border-inline-end:1px solid var(--psb-line);color:var(--psb-ink);font-weight:600;}
.psb-lockup--lockup-ledger-sheet .psb-lk-kicker{grid-column:2;grid-row:1;display:flex;align-items:center;padding:8px 14px;border-top:1px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-ledger-sheet .psb-lk-meta{grid-column:3;grid-row:1;display:flex;align-items:center;padding:8px 0 8px 14px;border-top:1px solid var(--psb-ink);border-bottom:1px solid var(--psb-line);border-inline-start:1px solid var(--psb-line);white-space:nowrap;}
.psb-lockup--lockup-ledger-sheet .psb-lk-title{grid-column:1 / -1;grid-row:2;padding:18px 0 14px;}
.psb-lockup--lockup-ledger-sheet .psb-lk-sub{grid-column:1 / -1;grid-row:3;max-width:none;padding-top:12px;border-top:1px dashed color-mix(in srgb,var(--psb-ink) 28%,transparent);}
.psb-lockup--lockup-bookplate-hanging{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 16px;align-items:baseline;}
.psb-lockup--lockup-bookplate-hanging .psb-lk-num{grid-column:1;grid-row:1;padding-bottom:10px;border-bottom:1px solid var(--psb-line);color:var(--psb-ink);font-weight:600;}
.psb-lockup--lockup-bookplate-hanging .psb-lk-kicker{grid-column:1;grid-row:1;padding-inline-start:34px;padding-bottom:10px;}
.psb-lockup--lockup-bookplate-hanging .psb-lk-meta{grid-column:2;grid-row:1;justify-self:end;padding-bottom:10px;border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-bookplate-hanging .psb-lk-title{grid-column:1 / -1;grid-row:2;font-family:var(--psb-font-display);font-weight:400;padding-top:18px;}
.psb-lockup--lockup-bookplate-hanging .psb-lk-sub{grid-column:1 / -1;grid-row:3;position:relative;margin-top:12px;padding-inline-start:clamp(2.2rem,9vw,6.2rem);max-width:min(100%,calc(44ch + clamp(2.2rem,9vw,6.2rem)));}
.psb-lockup--lockup-bookplate-hanging .psb-lk-sub::before{content:'';position:absolute;inset-inline-start:calc(clamp(2.2rem,9vw,6.2rem) - 16px);inset-block:4px;inline-size:1px;background:var(--psb-accent);}
.psb-lockup--lockup-widescreen-split{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px 14px;align-items:center;padding-top:20px;}
.psb-lockup--lockup-widescreen-split::after{content:'';position:absolute;inset-block-start:0;inset-inline:36px;block-size:3px;background:linear-gradient(90deg,var(--psb-ink) 0 22%,var(--psb-line) 22% 100%);pointer-events:none;}
.psb-lockup--lockup-widescreen-split .psb-lk-num{grid-column:1;grid-row:1;padding:3px 7px;background:var(--psb-ink);color:var(--psb-bg);font-weight:600;line-height:1;}
.psb-lockup--lockup-widescreen-split .psb-lk-kicker{grid-column:2;grid-row:1;}
.psb-lockup--lockup-widescreen-split .psb-lk-meta{grid-column:3;grid-row:1;justify-self:end;}
.psb-lockup--lockup-widescreen-split .psb-lk-title{grid-column:1 / -1;grid-row:2;padding-bottom:10px;border-bottom:1px solid var(--psb-line);}
.psb-lockup--lockup-widescreen-split .psb-lk-sub{grid-column:1 / -1;grid-row:3;}

@media(max-width:640px){
  .psb-lockup{padding:18px 18px 12px;}
  .psb-lockup--lockup-index-rail{margin-inline-start:18px;padding-inline-start:14px;}
  .psb-lockup--lockup-minimal-stair .psb-lk-title{padding-inline-start:14px;}
  .psb-lockup--lockup-minimal-stair .psb-lk-title::before{inline-size:8px;}
  .psb-lockup--lockup-minimal-stair .psb-lk-sub,
  .psb-lockup--lockup-minimal-stair .psb-lk-meta{margin-inline-start:18px;}
  .psb-lockup--lockup-stagger .psb-lk-title,
  .psb-lockup--lockup-stagger .psb-lk-sub,
  .psb-lockup--lockup-kinetic-cascade .psb-lk-title,
  .psb-lockup--lockup-kinetic-cascade .psb-lk-sub,
  .psb-lockup--lockup-superscript-index .psb-lk-sub{margin-inline-start:0;padding-inline-start:0;max-width:100%;}
  .psb-lockup--lockup-bookplate-hanging .psb-lk-sub{padding-inline-start:18px;max-width:100%;}
  .psb-lockup--lockup-bookplate-hanging .psb-lk-sub::before{inset-inline-start:6px;}
  .psb-lockup--lockup-widescreen-split::after{inset-inline:18px;}
  .psb-lockup--lockup-baseline,
  .psb-lockup--lockup-capsule-horizon,
  .psb-lockup--lockup-split,
  .psb-lockup--lockup-catalog-band,
  .psb-lockup--lockup-gallery-plinth,
  .psb-lockup--lockup-asymmetric-folio,
  .psb-lockup--lockup-editorial-mast,
  .psb-lockup--lockup-diagonal-balance,
  .psb-lockup--lockup-crosshair-folio,
  .psb-lockup--lockup-inverted-slab,
  .psb-lockup--lockup-split-folio-serif,
  .psb-lockup--lockup-floating-index-tag,
  .psb-lockup--lockup-kunsthalle-poster,
  .psb-lockup--lockup-ledger-sheet,
  .psb-lockup--lockup-bookplate-hanging,
  .psb-lockup--lockup-widescreen-split{display:flex;flex-direction:column;align-items:flex-start;text-align:start;gap:8px;}
  .psb-lockup--lockup-crosshair-folio::after{display:none;}
  .psb-lockup--lockup-crosshair-folio .psb-lk-num,
  .psb-lockup--lockup-crosshair-folio .psb-lk-kicker,
  .psb-lockup--lockup-crosshair-folio .psb-lk-title,
  .psb-lockup--lockup-crosshair-folio .psb-lk-meta,
  .psb-lockup--lockup-crosshair-folio .psb-lk-sub,
  .psb-lockup--lockup-catalog-band .psb-lk-num,
  .psb-lockup--lockup-catalog-band .psb-lk-kicker,
  .psb-lockup--lockup-split .psb-lk-sub,
  .psb-lockup--lockup-split .psb-lk-meta,
  .psb-lockup--lockup-gallery-plinth .psb-lk-sub,
  .psb-lockup--lockup-editorial-mast .psb-lk-num,
  .psb-lockup--lockup-editorial-mast .psb-lk-sub,
  .psb-lockup--lockup-editorial-mast .psb-lk-meta,
  .psb-lockup--lockup-ledger-sheet .psb-lk-num,
  .psb-lockup--lockup-ledger-sheet .psb-lk-kicker,
  .psb-lockup--lockup-ledger-sheet .psb-lk-meta{border-inline:0;padding-inline:0;text-align:start;justify-self:start;white-space:normal;}
  .psb-lockup--lockup-floating-index-tag .psb-lk-num{border-inline-start:0;padding-inline-start:0;font-size:clamp(2.2rem,10vw,3rem);}
  .psb-lockup--lockup-inverted-slab .psb-lk-kicker{padding-inline-start:0;}
  .psb-lockup--lockup-bookplate-hanging .psb-lk-kicker{padding-inline-start:0;}
  .psb-lockup--lockup-kunsthalle-poster{align-items:center;text-align:center;}
  .psb-lockup--lockup-kunsthalle-poster .psb-lk-kicker,
  .psb-lockup--lockup-kunsthalle-poster .psb-lk-meta{text-align:center;justify-self:center;}
  .psb-lockup--lockup-right-flush-monograph{align-items:flex-start;text-align:start;margin-inline-end:0;border-inline-end:0;border-inline-start:1px solid color-mix(in srgb,var(--psb-ink) 28%,transparent);padding-inline:16px 0;}
  .psb-lockup--lockup-right-flush-monograph::after{inset-inline:0 auto;}
  .psb-lockup--lockup-right-flush-monograph .psb-lk-sub{text-align:start;}
  .psb-lockup--lockup-duotone-stroke .psb-lk-num{display:none;}
}

/* Item caption & EXIF bar collapsing */
.psb-item-meta{display:block;}
.psb-item-cap{padding:7px 10px;font-size:12px;line-height:1.4;color:var(--psb-ink);background:color-mix(in srgb,var(--psb-bg-alt) 88%,transparent);border-top:1px solid var(--psb-line);}
.psb-item-exif{padding:4px 10px 7px;font-family:var(--psb-font-mono);font-size:11px;line-height:1.4;color:var(--psb-muted);background:color-mix(in srgb,var(--psb-bg-alt) 88%,transparent);}

@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{transition-duration:0.01ms !important;animation-duration:0.01ms !important;animation-delay:0ms !important;}
}
${lightOverrideCss}`.trim();
}
