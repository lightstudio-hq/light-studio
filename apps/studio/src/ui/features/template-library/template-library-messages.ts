import type { MajorBlockBucket, MajorBlockCategory } from '../page-editor/block-catalog-filter.js';
import { pickText, type Locale } from '../../app/messages.js';

export type PhotoTrait = 'any' | 'landscape' | 'portrait' | 'single' | 'multi' | 'story';

export interface TemplateLibraryFamilyCopy {
  readonly name: string;
  readonly summary: string;
}

export interface TemplateLibraryCopy {
  readonly pageTitle: string;
  readonly pageSubtitle: string;
  readonly tabs: {
    readonly sites: string;
    readonly pages: string;
    readonly blocks: string;
    readonly custom: string;
  };
  readonly toneToggleDark: string;
  readonly toneToggleLight: string;
  readonly staticThumbNotice: string;
  readonly loading: string;
  readonly loadError: string;
  readonly retry: string;
  readonly readOnlyNotice: string;
  readonly restoreBanner: {
    readonly title: string;
    readonly modeThemeOnly: string;
    readonly modeRemapBlocks: string;
    readonly modeRebuildStarter: string;
    readonly action: string;
    readonly confirmTitle: string;
    readonly confirmMessage: string;
    readonly confirmOk: string;
    readonly confirmCancel: string;
    readonly restoring: string;
    readonly restoredNotice: string;
  };
  readonly sitesTab: {
    readonly stylesHeading: string;
    readonly currentStyleBadge: string;
    readonly swapStyleButton: string;
    readonly startersHeading: string;
    readonly previewButton: string;
    readonly applyStarterButton: string;
    readonly pagesCount: string;
    readonly emptyStarters: string;
  };
  readonly pagesTab: {
    readonly familyLabel: string;
    readonly searchPlaceholder: string;
    readonly newPageButton: string;
    readonly replacePageButton: string;
    readonly previewButton: string;
    readonly clampedHint: string;
    readonly blocksCount: string;
    readonly empty: string;
    readonly clearFilters: string;
  };
  readonly blocksTab: {
    readonly collapseFilters: string;
    readonly expandFilters: string;
    readonly expandRow: string;
    readonly collapseRow: string;
    readonly familyRowLabel: string;
    readonly majorRowLabel: string;
    readonly fineRowLabel: string;
    readonly traitRowLabel: string;
    readonly searchRowLabel: string;
    readonly allFamilies: string;
    readonly customFamily: string;
    readonly favoritesChip: string;
    readonly recentChip: string;
    readonly searchPlaceholder: string;
    readonly hotLabel: string;
    readonly resultCount: string;
    readonly clearFilters: string;
    readonly addToPage: string;
    readonly previewButton: string;
    readonly favoriteAdd: string;
    readonly favoriteRemove: string;
    readonly clampedHint: string;
    readonly interactiveBadge: string;
    readonly loadMore: string;
    readonly empty: string;
    readonly hotTerms: readonly [string, string, string, string, string];
  };
  readonly customTab: {
    readonly customBlocksHeading: string;
    readonly customBlocksEmpty: string;
    readonly savedCompositionsHeading: string;
    readonly savedCompositionsEmpty: string;
    readonly favoritesHeading: string;
    readonly favoritesEmpty: string;
    readonly recentHeading: string;
    readonly recentEmpty: string;
  };
  readonly families: Readonly<Record<string, TemplateLibraryFamilyCopy>>;
  readonly majors: Readonly<Record<MajorBlockCategory, string>>;
  readonly majorLabels: Readonly<Record<MajorBlockBucket, string>>;
  readonly fines: Readonly<Record<string, string>>;
  readonly traits: Readonly<Record<PhotoTrait, string>>;
  readonly capacity: {
    readonly single: string;
    readonly multi: string;
    readonly pair: string;
    readonly textFocus: string;
  };
  readonly backToTop: string;
  readonly previewModal: {
    readonly close: string;
    readonly deviceDesktop: string;
    readonly deviceTablet: string;
    readonly deviceMobile: string;
    readonly toneDark: string;
    readonly toneLight: string;
    readonly sourceSample: string;
    readonly sourceSite: string;
    readonly variantLabel: string;
    readonly addToPage: string;
    readonly createPage: string;
    readonly replacePage: string;
    readonly applyStarter: string;
  };
  readonly pagePicker: {
    readonly titleAddBlock: string;
    readonly titleReplaceComposition: string;
    readonly subtitleAddBlock: string;
    readonly subtitleReplaceComposition: string;
    readonly replaceWarning: string;
    readonly homeBadge: string;
    readonly navBadge: string;
    readonly standaloneBadge: string;
    readonly createPageAndAdd: string;
    readonly emptyPages: string;
    readonly applying: string;
    readonly appliedSuccess: string;
    readonly goToPage: string;
    readonly nonV2Unsupported: string;
    readonly close: string;
  };
  readonly createPageModal: {
    readonly title: string;
    readonly subtitle: string;
    readonly pageTitleLabel: string;
    readonly pageTitlePlaceholder: string;
    readonly defaultTitlePrefix: string;
    readonly slugLabel: string;
    readonly slugHint: string;
    readonly slugRequired: string;
    readonly slugInvalid: string;
    readonly slugDuplicate: string;
    readonly slugReserved: string;
    readonly kindLabel: string;
    readonly kindGallery: string;
    readonly kindAbout: string;
    readonly kindCustom: string;
    readonly incompatibleKindNotice: string;
    readonly placementLabel: string;
    readonly placementNav: string;
    readonly placementNavHint: string;
    readonly placementStandalone: string;
    readonly placementStandaloneHint: string;
    readonly cancel: string;
    readonly submit: string;
    readonly creating: string;
  };
  readonly styleSwap: {
    readonly title: string;
    readonly tier1Tab: string;
    readonly tier1Summary: string;
    readonly tier2Tab: string;
    readonly tier2Summary: string;
    readonly tier3Tab: string;
    readonly tier3Summary: string;
    readonly targetFamilyLabel: string;
    readonly toneChoiceLabel: string;
    readonly toneFollowCurrent: string;
    readonly toneLight: string;
    readonly toneDark: string;
    readonly starterLabel: string;
    readonly tier3Warning: string;
    readonly applyThemeBtn: string;
    readonly applyRemapBtn: string;
    readonly applyStarterBtn: string;
    readonly applying: string;
    readonly cancel: string;
    readonly close: string;
    readonly doneTheme: string;
    readonly doneRemap: string;
    readonly keptBlocksHint: string;
    readonly doneStarter: string;
    readonly reasonLabels: Readonly<Record<string, string>>;
  };
}

const zhCN: TemplateLibraryCopy = {
  pageTitle: '模板库',
  pageSubtitle: '挑选整站模板、整页版式或单个板块，预览后再放到你的网站里',
  tabs: {
    sites: '整站模板',
    pages: '整页模板',
    blocks: '单个板块',
    custom: '自定义',
  },
  toneToggleDark: '深色底预览',
  toneToggleLight: '浅色底预览',
  staticThumbNotice: '',
  loading: '正在加载模板库…',
  loadError: '模板库加载失败',
  retry: '重试',
  readOnlyNotice: '当前站点为只读或旧版格式，仅支持浏览与实时预览，不能修改页面。',
  restoreBanner: {
    title: '刚刚调整了全站样式',
    modeThemeOnly: '上次修改：仅调整了配色与字体',
    modeRemapBlocks: '上次修改：替换了全站板块风格',
    modeRebuildStarter: '上次修改：套用了整站模板',
    action: '恢复切换前',
    confirmTitle: '确认恢复到切换前的样式？',
    confirmMessage: '恢复后将撤回上次的全站样式或模板改动，照片、作品和合集不会受影响。',
    confirmOk: '确定',
    confirmCancel: '取消',
    restoring: '正在恢复…',
    restoredNotice: '已恢复到切换前的状态',
  },
  sitesTab: {
    stylesHeading: '网站风格',
    currentStyleBadge: '当前使用',
    swapStyleButton: '切换风格',
    startersHeading: '整站模板',
    previewButton: '预览',
    applyStarterButton: '套用整站',
    pagesCount: '{count} 个页面',
    emptyStarters: '暂未找到官方整站模板',
  },
  pagesTab: {
    familyLabel: '风格',
    searchPlaceholder: '搜索整页名称或用途…',
    newPageButton: '新建页面',
    replacePageButton: '替换已有页面',
    previewButton: '预览',
    clampedHint: '长整页 · 点开看全貌',
    blocksCount: '{count} 个板块',
    empty: '没有符合条件的整页模板',
    clearFilters: '清空条件',
  },
  blocksTab: {
    collapseFilters: '收起筛选',
    expandFilters: '展开筛选',
    expandRow: '展开全部',
    collapseRow: '收起',
    familyRowLabel: '风格',
    majorRowLabel: '大类',
    fineRowLabel: '细类',
    traitRowLabel: '照片特点',
    searchRowLabel: '搜索',
    allFamilies: '全部风格',
    customFamily: '自定义',
    favoritesChip: '已收藏',
    recentChip: '最近用过',
    searchPlaceholder: '搜索板块名称、风格或版式…',
    hotLabel: '热门：',
    resultCount: '共 {count} 个板块',
    clearFilters: '清空条件',
    addToPage: '添加到页面',
    previewButton: '预览',
    favoriteAdd: '收藏此板块',
    favoriteRemove: '取消收藏',
    clampedHint: '长版式 · 点开看全貌',
    interactiveBadge: '带交互动效',
    loadMore: '加载更多',
    empty: '没有符合筛选条件的板块，试试放宽条件或清空筛选。',
    hotTerms: ['头图', '瀑布流', '双拼', '时间轴', '详情'],
  },
  customTab: {
    customBlocksHeading: '本站自定义板块',
    customBlocksEmpty: '当前站点还没有放入自定义板块',
    savedCompositionsHeading: '我保存的整页版式',
    savedCompositionsEmpty: '还没有保存过整页版式，在页面编辑器中可将整页存为模板。',
    favoritesHeading: '已收藏的模板与板块',
    favoritesEmpty: '浏览时点心形图标收藏常用板块或整页，方便下次快速找到。',
    recentHeading: '最近用过',
    recentEmpty: '最近添加到页面或新建页面用过的模板会出现在这里。',
  },
  families: {
    'swiss-editorial': {
      name: '瑞士杂志风',
      summary: '锐利网格与杂志式标题比例，适合纪实、建筑与街头作品集',
    },
    'soft-minimal': {
      name: '柔和极简风',
      summary: '大留白、轻柔弧度与舒缓节奏，适合人像、静物与日常系列',
    },
  },
  majors: {
    all: '全部',
    opening: '开场与标题',
    gallery: '照片与图文',
    narrative: '互动与叙事',
    detail: '关于与详情',
  },
  majorLabels: {
    opening: '开场与标题',
    gallery: '照片与图文',
    narrative: '互动与叙事',
    detail: '关于与详情',
  },
  fines: {
    hero: '开场头图',
    opening: '序幕大屏',
    titles: '标题封面',
    gallery: '画廊网格',
    waterfall: '瀑布流',
    'pure-photo': '纯图展示',
    'single-photo': '单张聚焦',
    'full-bleed': '铺满全屏',
    'editorial-layout': '杂志图文',
    'editorial-text': '长文排版',
    'editorial-utility': '辅助目录',
    curatorial: '策展陈列',
    portfolio: '作品集锦',
    'scroll-story': '滚动故事',
    timeline: '时间轴',
    book: '翻页画册',
    fan: '扇形展开',
    accordion: '折叠展开',
    compare: '前后对比',
    interactive: '趣味互动',
    'spatial-lab': '空间视差',
    'three-craft': '立体陈列',
    detail: '作品详情',
    about: '关于作者',
    other: '其他版式',
  },
  traits: {
    any: '不限',
    landscape: '适合横图',
    portrait: '适合竖图',
    single: '单图焦点',
    multi: '多图画廊',
    story: '带文字故事',
  },
  capacity: {
    single: '单张照片',
    multi: '多张照片',
    pair: '双图对比',
    textFocus: '图文叙事',
  },
  backToTop: '回到顶部',
  previewModal: {
    close: '关闭预览',
    deviceDesktop: '电脑屏幕预览',
    deviceTablet: '平板预览',
    deviceMobile: '手机预览',
    toneDark: '切换深色底',
    toneLight: '切换浅色底',
    sourceSample: '示例图',
    sourceSite: '我的照片',
    variantLabel: '变体',
    addToPage: '添加到页面',
    createPage: '新建页面',
    replacePage: '替换已有页面',
    applyStarter: '套用整站',
  },
  pagePicker: {
    titleAddBlock: '添加到哪个页面',
    titleReplaceComposition: '替换哪个页面的版式',
    subtitleAddBlock: '选择后将把「{name}」追加到该页面末尾，不会影响已有内容。',
    subtitleReplaceComposition: '选择后将用「{name}」替换该页当前全部板块。',
    replaceWarning: '替换后原页面的板块排布会被覆盖，页面标题与简介保留。',
    homeBadge: '首页',
    navBadge: '顶部菜单',
    standaloneBadge: '独立页',
    createPageAndAdd: '新建页面并添加',
    emptyPages: '当前站点还没有可编辑的页面，可以先新建一个页面。',
    applying: '正在写入页面…',
    appliedSuccess: '已更新到页面「{title}」',
    goToPage: '去编辑此页',
    nonV2Unsupported: '该页面仍是旧版格式，暂不支持直接添加板块或替换整页版式。',
    close: '关闭',
  },
  createPageModal: {
    title: '新建页面',
    subtitle: '将用「{name}」作为新页面的初始版式。',
    pageTitleLabel: '页面名称',
    pageTitlePlaceholder: '例如：城市漫步系列',
    defaultTitlePrefix: '新页面',
    slugLabel: '页面网址后缀',
    slugHint: '仅用小写字母、数字和短横线，决定访问地址',
    slugRequired: '请填写页面网址后缀',
    slugInvalid: '网址后缀只能包含小写字母、数字和短横线，且不能以短横线开头或结尾',
    slugDuplicate: '这个网址后缀已被其他页面占用，请换一个',
    slugReserved: '这是系统保留地址，请换一个名称',
    kindLabel: '页面类型',
    kindGallery: '作品展示页',
    kindAbout: '关于与联系',
    kindCustom: '自定义页面',
    incompatibleKindNotice: '该板块或版式仅适用于系统专用页面，无法用于新建普通页面。',
    placementLabel: '显示位置',
    placementNav: '显示在网站顶部菜单',
    placementNavHint: '访客打开网站就能从顶部菜单直接点进这页',
    placementStandalone: '不加入顶部菜单（独立页）',
    placementStandaloneHint: '只通过网址或板块按钮打开，不占用顶部菜单',
    cancel: '取消',
    submit: '确定',
    creating: '正在创建…',
  },
  styleSwap: {
    title: '切换网站风格或套用模板',
    tier1Tab: '只换配色和字体',
    tier1Summary: '保留当前全部页面和板块结构，只调整全站颜色、字体、圆角与按钮样式。',
    tier2Tab: '替换板块样式',
    tier2Summary: '保留你的文字和照片，将所有板块尽量转换成目标风格的对应版式。',
    tier3Tab: '按整站模板重建',
    tier3Summary: '按选中的整站模板重新生成整套页面骨架；原有页面会自动归档保留。',
    targetFamilyLabel: '目标网站风格',
    toneChoiceLabel: '底色偏好',
    toneFollowCurrent: '跟随当前明暗',
    toneLight: '浅色纸面',
    toneDark: '深色暗房',
    starterLabel: '选择整站模板',
    tier3Warning: '原有页面会被安全归档并保留，你的照片、作品和合集不受影响，切换后可随时恢复',
    applyThemeBtn: '确定',
    applyRemapBtn: '切换风格',
    applyStarterBtn: '套用整站',
    applying: '正在切换…',
    cancel: '取消',
    close: '关闭',
    doneTheme: '已应用新的配色与字体方案',
    doneRemap: '已切换全站板块风格，共替换 {remapped} 个板块',
    keptBlocksHint: '其中 {count} 个自定义或特殊板块已保留原样',
    doneStarter: '已套用整站模板，共生成 {created} 个新页面',
    reasonLabels: {
      'not-a-project': '当前目录不是有效的站点项目',
      'invalid-state': '当前站点状态或目标模板暂不满足切换条件',
      'not-found': '找不到对应的模板或项目文件',
      'no-compatible-block': '目标风格中没有可直接替换的兼容板块',
    },
  },
};

const zhTW: TemplateLibraryCopy = {
  pageTitle: '範本庫',
  pageSubtitle: '挑選整站範本、整頁版式或單個板塊，預覽後再放到你的網站裡',
  tabs: {
    sites: '整站範本',
    pages: '整頁範本',
    blocks: '單個板塊',
    custom: '自訂',
  },
  toneToggleDark: '深色底預覽',
  toneToggleLight: '淺色底預覽',
  staticThumbNotice: '',
  loading: '正在載入範本庫…',
  loadError: '範本庫載入失敗',
  retry: '重試',
  readOnlyNotice: '目前網站為唯讀或舊版格式，僅支援瀏覽與即時預覽，無法修改頁面。',
  restoreBanner: {
    title: '剛剛調整了全站樣式',
    modeThemeOnly: '上次修改：僅調整了配色與字體',
    modeRemapBlocks: '上次修改：替換了全站板塊風格',
    modeRebuildStarter: '上次修改：套用了整站範本',
    action: '恢復切換前',
    confirmTitle: '確認恢復到切換前的樣式？',
    confirmMessage: '恢復後將撤回上次的全站樣式或範本改動，照片、作品和合集不會受影響。',
    confirmOk: '確定',
    confirmCancel: '取消',
    restoring: '正在恢復…',
    restoredNotice: '已恢復到切換前的狀態',
  },
  sitesTab: {
    stylesHeading: '網站風格',
    currentStyleBadge: '目前使用',
    swapStyleButton: '切換風格',
    startersHeading: '整站範本',
    previewButton: '預覽',
    applyStarterButton: '套用整站',
    pagesCount: '{count} 個頁面',
    emptyStarters: '尚未找到官方整站範本',
  },
  pagesTab: {
    familyLabel: '風格',
    searchPlaceholder: '搜尋整頁名稱或用途…',
    newPageButton: '新增頁面',
    replacePageButton: '替換已有頁面',
    previewButton: '預覽',
    clampedHint: '長整頁 · 點開看全貌',
    blocksCount: '{count} 個板塊',
    empty: '沒有符合條件的整頁範本',
    clearFilters: '清空條件',
  },
  blocksTab: {
    collapseFilters: '收起篩選',
    expandFilters: '展開篩選',
    expandRow: '展開全部',
    collapseRow: '收合',
    familyRowLabel: '風格',
    majorRowLabel: '大類',
    fineRowLabel: '細類',
    traitRowLabel: '照片特點',
    searchRowLabel: '搜尋',
    allFamilies: '全部風格',
    customFamily: '自訂',
    favoritesChip: '已收藏',
    recentChip: '最近用過',
    searchPlaceholder: '搜尋板塊名稱、風格或版式…',
    hotLabel: '熱門：',
    resultCount: '共 {count} 個板塊',
    clearFilters: '清空條件',
    addToPage: '新增到頁面',
    previewButton: '預覽',
    favoriteAdd: '收藏此板塊',
    favoriteRemove: '取消收藏',
    clampedHint: '長版式 · 點開看全貌',
    interactiveBadge: '帶互動動效',
    loadMore: '載入更多',
    empty: '沒有符合篩選條件的板塊，試著放寬條件或清空篩選。',
    hotTerms: ['首圖', '瀑布流', '雙拼', '時間軸', '詳情'],
  },
  customTab: {
    customBlocksHeading: '本站自訂板塊',
    customBlocksEmpty: '目前網站還沒有放入自訂板塊',
    savedCompositionsHeading: '我儲存的整頁版式',
    savedCompositionsEmpty: '還沒有儲存過整頁版式，在頁面編輯器中可將整頁存為範本。',
    favoritesHeading: '已收藏的範本與板塊',
    favoritesEmpty: '瀏覽時點心形圖示收藏常用板塊或整頁，方便下次快速找到。',
    recentHeading: '最近用過',
    recentEmpty: '最近新增到頁面或新建頁面用過的範本會出現在這裡。',
  },
  families: {
    'swiss-editorial': {
      name: '瑞士雜誌風',
      summary: '俐落網格與雜誌式標題比例，適合紀實、建築與街頭作品集',
    },
    'soft-minimal': {
      name: '柔和極簡風',
      summary: '大留白、輕柔弧度與舒緩節奏，適合人像、靜物與日常系列',
    },
  },
  majors: {
    all: '全部',
    opening: '開場與標題',
    gallery: '照片與圖文',
    narrative: '互動與敘事',
    detail: '關於與詳情',
  },
  majorLabels: {
    opening: '開場與標題',
    gallery: '照片與圖文',
    narrative: '互動與敘事',
    detail: '關於與詳情',
  },
  fines: {
    hero: '開場首圖',
    opening: '序幕大屏',
    titles: '標題封面',
    gallery: '畫廊網格',
    waterfall: '瀑布流',
    'pure-photo': '純圖展示',
    'single-photo': '單張聚焦',
    'full-bleed': '滿版全螢幕',
    'editorial-layout': '雜誌圖文',
    'editorial-text': '長文排版',
    'editorial-utility': '輔助目錄',
    curatorial: '策展陳列',
    portfolio: '作品集錦',
    'scroll-story': '捲動故事',
    timeline: '時間軸',
    book: '翻頁畫冊',
    fan: '扇形展開',
    accordion: '摺疊展開',
    compare: '前後對比',
    interactive: '趣味互動',
    'spatial-lab': '空間視差',
    'three-craft': '立體陳列',
    detail: '作品詳情',
    about: '關於作者',
    other: '其他版式',
  },
  traits: {
    any: '不限',
    landscape: '適合橫圖',
    portrait: '適合直圖',
    single: '單圖焦點',
    multi: '多圖畫廊',
    story: '帶文字故事',
  },
  capacity: {
    single: '單張照片',
    multi: '多張照片',
    pair: '雙圖對比',
    textFocus: '圖文敘事',
  },
  backToTop: '回到頂部',
  previewModal: {
    close: '關閉預覽',
    deviceDesktop: '電腦螢幕預覽',
    deviceTablet: '平板預覽',
    deviceMobile: '手機預覽',
    toneDark: '切換深色底',
    toneLight: '切換淺色底',
    sourceSample: '範例圖',
    sourceSite: '我的照片',
    variantLabel: '變體',
    addToPage: '新增到頁面',
    createPage: '新增頁面',
    replacePage: '替換已有頁面',
    applyStarter: '套用整站',
  },
  pagePicker: {
    titleAddBlock: '新增到哪個頁面',
    titleReplaceComposition: '替換哪個頁面的版式',
    subtitleAddBlock: '選擇後將把「{name}」追加到該頁面末尾，不會影響已有內容。',
    subtitleReplaceComposition: '選擇後將用「{name}」替換該頁目前全部板塊。',
    replaceWarning: '替換後原頁面的板塊排布會被覆蓋，頁面標題與簡介保留。',
    homeBadge: '首頁',
    navBadge: '頂部選單',
    standaloneBadge: '獨立頁',
    createPageAndAdd: '新增頁面並加入',
    emptyPages: '目前網站還沒有可編輯的頁面，可以先新增一個頁面。',
    applying: '正在寫入頁面…',
    appliedSuccess: '已更新到頁面「{title}」',
    goToPage: '去編輯此頁',
    nonV2Unsupported: '此頁面仍為舊版格式，暫不支援直接新增板塊或替換整頁版式。',
    close: '關閉',
  },
  createPageModal: {
    title: '新增頁面',
    subtitle: '將用「{name}」作為新頁面的初始版式。',
    pageTitleLabel: '頁面名稱',
    pageTitlePlaceholder: '例如：城市漫步系列',
    defaultTitlePrefix: '新頁面',
    slugLabel: '頁面網址後綴',
    slugHint: '僅用小寫字母、數字和短橫線，決定訪問網址',
    slugRequired: '請填寫頁面網址後綴',
    slugInvalid: '網址後綴只能包含小寫字母、數字和短橫線，且不能以短橫線開頭或結尾',
    slugDuplicate: '這個網址後綴已被其他頁面佔用，請換一個',
    slugReserved: '這是系統保留網址，請換一個名稱',
    kindLabel: '頁面類型',
    kindGallery: '作品展示頁',
    kindAbout: '關於與聯絡',
    kindCustom: '自訂頁面',
    incompatibleKindNotice: '此板塊或版式僅適用於系統專用頁面，無法用於建立一般頁面。',
    placementLabel: '顯示位置',
    placementNav: '顯示在網站頂部選單',
    placementNavHint: '訪客開啟網站就能從頂部選單直接點進這頁',
    placementStandalone: '不加入頂部選單（獨立頁）',
    placementStandaloneHint: '只透過網址或板塊按鈕開啟，不佔用頂部選單',
    cancel: '取消',
    submit: '確定',
    creating: '正在建立…',
  },
  styleSwap: {
    title: '切換網站風格或套用範本',
    tier1Tab: '只換配色和字體',
    tier1Summary: '保留目前全部頁面和板塊結構，只調整全站顏色、字體、圓角與按鈕樣式。',
    tier2Tab: '替換板塊風格',
    tier2Summary: '保留你的文字和照片，將所有板塊盡量轉換成目標風格的對應版式。',
    tier3Tab: '按整站範本重建',
    tier3Summary: '按選中的整站範本重新生成整套頁面骨架；原有頁面會自動歸檔保留。',
    targetFamilyLabel: '目標網站風格',
    toneChoiceLabel: '底色偏好',
    toneFollowCurrent: '跟隨目前明暗',
    toneLight: '淺色紙面',
    toneDark: '深色暗房',
    starterLabel: '選擇整站範本',
    tier3Warning: '原有頁面會被安全歸檔並保留，你的照片、作品和合集不受影響，切換後可隨時還原',
    applyThemeBtn: '確定',
    applyRemapBtn: '切換風格',
    applyStarterBtn: '套用整站',
    applying: '正在切換…',
    cancel: '取消',
    close: '關閉',
    doneTheme: '已套用新的配色與字體方案',
    doneRemap: '已切換全站板塊風格，共替換 {remapped} 個板塊',
    keptBlocksHint: '其中 {count} 個自訂或特殊板塊已保留原樣',
    doneStarter: '已套用整站範本，共生成 {created} 個新頁面',
    reasonLabels: {
      'not-a-project': '目前目錄不是有效的網站專案',
      'invalid-state': '目前網站狀態或目標範本暫不滿足切換條件',
      'not-found': '找不到對應的範本或專案檔案',
      'no-compatible-block': '目標風格中沒有可直接替換的相容板塊',
    },
  },
};

const en: TemplateLibraryCopy = {
  pageTitle: 'Templates',
  pageSubtitle:
    'Choose full-site starters, page layouts, or single blocks, and preview before adding',
  tabs: {
    sites: 'Site Starters',
    pages: 'Page Layouts',
    blocks: 'Single Blocks',
    custom: 'Custom',
  },
  toneToggleDark: 'Preview on dark background',
  toneToggleLight: 'Preview on light background',
  staticThumbNotice:
    'Static thumbnails show layout structure only; live previews and added blocks render in your site language.',
  loading: 'Loading template library...',
  loadError: 'Failed to load template library',
  retry: 'Retry',
  readOnlyNotice:
    'This site is read-only or legacy format; live previews work, but page changes are disabled.',
  restoreBanner: {
    title: 'Site style was recently changed',
    modeThemeOnly: 'Last change: colors and typography only',
    modeRemapBlocks: 'Last change: switched block style family',
    modeRebuildStarter: 'Last change: applied full-site starter',
    action: 'Restore Previous',
    confirmTitle: 'Restore previous site style?',
    confirmMessage:
      'This reverts your last style swap or starter rebuild while keeping all photos, works, and collections intact.',
    confirmOk: 'Confirm',
    confirmCancel: 'Cancel',
    restoring: 'Restoring...',
    restoredNotice: 'Restored to the previous state',
  },
  sitesTab: {
    stylesHeading: 'Site Styles',
    currentStyleBadge: 'Active',
    swapStyleButton: 'Switch Style',
    startersHeading: 'Site Starters',
    previewButton: 'Preview',
    applyStarterButton: 'Apply Starter',
    pagesCount: '{count} pages',
    emptyStarters: 'No official site starters available',
  },
  pagesTab: {
    familyLabel: 'Style',
    searchPlaceholder: 'Search page templates...',
    newPageButton: 'New Page',
    replacePageButton: 'Replace Page',
    previewButton: 'Preview',
    clampedHint: 'Long layout - click to view full',
    blocksCount: '{count} blocks',
    empty: 'No page layouts match your filters',
    clearFilters: 'Clear Filters',
  },
  blocksTab: {
    collapseFilters: 'Hide Filters',
    expandFilters: 'Show Filters',
    expandRow: 'Show all',
    collapseRow: 'Less',
    familyRowLabel: 'Style',
    majorRowLabel: 'Group',
    fineRowLabel: 'Category',
    traitRowLabel: 'Photo Fit',
    searchRowLabel: 'Search',
    allFamilies: 'All Styles',
    customFamily: 'Custom',
    favoritesChip: 'Favorites',
    recentChip: 'Recent',
    searchPlaceholder: 'Search block names, styles, or layouts...',
    hotLabel: 'Popular:',
    resultCount: '{count} blocks',
    clearFilters: 'Clear Filters',
    addToPage: 'Add to Page',
    previewButton: 'Preview',
    favoriteAdd: 'Save to favorites',
    favoriteRemove: 'Remove from favorites',
    clampedHint: 'Tall block - click to view full',
    interactiveBadge: 'Interactive',
    loadMore: 'Load More',
    empty: 'No blocks match your filters. Try clearing or broadening your selection.',
    hotTerms: ['Hero', 'Masonry', 'Split', 'Timeline', 'Detail'],
  },
  customTab: {
    customBlocksHeading: 'Site Custom Blocks',
    customBlocksEmpty: 'No custom blocks added to this site yet',
    savedCompositionsHeading: 'Saved Page Layouts',
    savedCompositionsEmpty: 'No saved page layouts yet. Save any page layout from the page editor.',
    favoritesHeading: 'Favorite Blocks & Pages',
    favoritesEmpty:
      'Click the heart icon while browsing to bookmark favorite blocks or page layouts.',
    recentHeading: 'Recently Used',
    recentEmpty: 'Blocks and page layouts you recently added to pages will appear here.',
  },
  families: {
    'swiss-editorial': {
      name: 'Swiss Editorial',
      summary:
        'Sharp grids and editorial type proportions for documentary, architecture, and street series',
    },
    'soft-minimal': {
      name: 'Soft Minimal',
      summary: 'Generous whitespace and gentle framing for portraits, still life, and quiet series',
    },
  },
  majors: {
    all: 'All',
    opening: 'Openings & Titles',
    gallery: 'Galleries & Editorial',
    narrative: 'Stories & Motion',
    detail: 'About & Details',
  },
  majorLabels: {
    opening: 'Openings & Titles',
    gallery: 'Galleries & Editorial',
    narrative: 'Stories & Motion',
    detail: 'About & Details',
  },
  fines: {
    hero: 'Hero Banner',
    opening: 'Full Curtain',
    titles: 'Title Cover',
    gallery: 'Gallery Grid',
    waterfall: 'Waterfall',
    'pure-photo': 'Pure Photo',
    'single-photo': 'Single Focus',
    'full-bleed': 'Full Bleed',
    'editorial-layout': 'Editorial Split',
    'editorial-text': 'Longform Text',
    'editorial-utility': 'Index & Notes',
    curatorial: 'Curatorial',
    portfolio: 'Portfolio Grid',
    'scroll-story': 'Scroll Story',
    timeline: 'Timeline',
    book: 'Page Flip Book',
    fan: 'Fan Deck',
    accordion: 'Accordion',
    compare: 'Before & After',
    interactive: 'Interactive',
    'spatial-lab': 'Spatial Parallax',
    'three-craft': '3D Showcase',
    detail: 'Work Detail',
    about: 'About & Bio',
    other: 'Other',
  },
  traits: {
    any: 'Any',
    landscape: 'Landscape Fit',
    portrait: 'Portrait Fit',
    single: 'Single Focus',
    multi: 'Multi-Photo Grid',
    story: 'With Story Copy',
  },
  capacity: {
    single: 'Single photo',
    multi: 'Multi-photo',
    pair: '2-photo compare',
    textFocus: 'Photo & story',
  },
  backToTop: 'Back to Top',
  previewModal: {
    close: 'Close preview',
    deviceDesktop: 'Desktop preview',
    deviceTablet: 'Tablet preview',
    deviceMobile: 'Mobile preview',
    toneDark: 'Switch to dark background',
    toneLight: 'Switch to light background',
    sourceSample: 'Sample Photos',
    sourceSite: 'My Photos',
    variantLabel: 'Variant',
    addToPage: 'Add to Page',
    createPage: 'New Page',
    replacePage: 'Replace Page',
    applyStarter: 'Apply Starter',
  },
  pagePicker: {
    titleAddBlock: 'Choose Target Page',
    titleReplaceComposition: 'Choose Page to Replace',
    subtitleAddBlock:
      'Appends "{name}" to the bottom of the selected page without changing existing blocks.',
    subtitleReplaceComposition: 'Replaces all blocks on the selected page with "{name}".',
    replaceWarning: 'Existing blocks on that page will be replaced; page title and intro remain.',
    homeBadge: 'Home',
    navBadge: 'Top Menu',
    standaloneBadge: 'Standalone',
    createPageAndAdd: 'New Page & Add',
    emptyPages: 'No editable pages yet. Create a new page first.',
    applying: 'Updating page...',
    appliedSuccess: 'Updated page "{title}"',
    goToPage: 'Open Page Editor',
    nonV2Unsupported: 'This page uses the legacy format and cannot receive v2 blocks or layouts.',
    close: 'Close',
  },
  createPageModal: {
    title: 'New Page',
    subtitle: 'Creates a new page starting with "{name}".',
    pageTitleLabel: 'Page Title',
    pageTitlePlaceholder: 'e.g. City Walk Series',
    defaultTitlePrefix: 'New Page',
    slugLabel: 'Page URL Slug',
    slugHint: 'Lowercase letters, numbers, and hyphens only',
    slugRequired: 'Please enter a URL slug',
    slugInvalid: 'Use lowercase letters, numbers, and hyphens, without leading or trailing hyphens',
    slugDuplicate: 'That URL slug is already used by another page',
    slugReserved: 'That URL slug is reserved by the system',
    kindLabel: 'Page Kind',
    kindGallery: 'Gallery Page',
    kindAbout: 'About & Contact',
    kindCustom: 'Custom Page',
    incompatibleKindNotice:
      'This block or composition is restricted to special pages and cannot create a regular page.',
    placementLabel: 'Menu Placement',
    placementNav: 'Show in top menu',
    placementNavHint: 'Visitors can click straight into this page from the main navigation bar',
    placementStandalone: 'Not in top menu (standalone)',
    placementStandaloneHint: 'Accessible by link or block button without adding to the top menu',
    cancel: 'Cancel',
    submit: 'Confirm',
    creating: 'Creating...',
  },
  styleSwap: {
    title: 'Switch Site Style or Starter',
    tier1Tab: 'Colors & Fonts Only',
    tier1Summary:
      'Keep all current pages and blocks while updating palette, fonts, corners, and buttons.',
    tier2Tab: 'Remap Block Style',
    tier2Summary:
      'Keep your text and photos while translating blocks to their equivalents in another family.',
    tier3Tab: 'Rebuild From Starter',
    tier3Summary:
      'Generate a fresh set of pages from a site starter; existing pages are archived safely.',
    targetFamilyLabel: 'Target Style Family',
    toneChoiceLabel: 'Surface Tone',
    toneFollowCurrent: 'Keep Current',
    toneLight: 'Light Paper',
    toneDark: 'Darkroom',
    starterLabel: 'Choose Site Starter',
    tier3Warning:
      'Existing pages are safely archived and your photos, works, and collections stay untouched. You can restore anytime.',
    applyThemeBtn: 'Confirm',
    applyRemapBtn: 'Switch Style',
    applyStarterBtn: 'Apply Starter',
    applying: 'Applying...',
    cancel: 'Cancel',
    close: 'Close',
    doneTheme: 'Updated colors and typography',
    doneRemap: 'Switched style family across {remapped} blocks',
    keptBlocksHint: '{count} custom or special blocks were kept as-is',
    doneStarter: 'Applied starter template and created {created} pages',
    reasonLabels: {
      'not-a-project': 'This folder is not a valid site project',
      'invalid-state': 'The current site state or starter template cannot be switched right now',
      'not-found': 'The requested template or project file could not be found',
      'no-compatible-block': 'No compatible block exists in the target style family',
    },
  },
};

const ja: TemplateLibraryCopy = {
  pageTitle: 'テンプレート',
  pageSubtitle: 'サイト一式・ページ構成・単体ブロックをプレビューしてから追加できます',
  tabs: {
    sites: 'サイト一式',
    pages: 'ページ構成',
    blocks: '単体ブロック',
    custom: 'カスタム',
  },
  toneToggleDark: 'ダーク背景でプレビュー',
  toneToggleLight: 'ライト背景でプレビュー',
  staticThumbNotice:
    'サムネイルはレイアウト見本です。ライブプレビューと追加後のブロックはサイト言語で表示されます。',
  loading: 'テンプレートを読み込んでいます…',
  loadError: 'テンプレートの読み込みに失敗しました',
  retry: '再試行',
  readOnlyNotice:
    '現在のサイトは読み取り専用または旧形式のため、閲覧とプレビューのみ利用できます。',
  restoreBanner: {
    title: 'サイトスタイルを変更したばかりです',
    modeThemeOnly: '前回の変更：配色とフォントのみ調整',
    modeRemapBlocks: '前回の変更：ブロックスタイルを切り替え',
    modeRebuildStarter: '前回の変更：サイト一式テンプレートを適用',
    action: '変更前に戻す',
    confirmTitle: '変更前のスタイルに戻しますか？',
    confirmMessage:
      '前回のスタイルやテンプレートの変更を取り消します。写真・作品・コレクションは保持されます。',
    confirmOk: '確定',
    confirmCancel: 'キャンセル',
    restoring: '復元中…',
    restoredNotice: '変更前の状態に復元しました',
  },
  sitesTab: {
    stylesHeading: 'サイトスタイル',
    currentStyleBadge: '使用中',
    swapStyleButton: 'スタイル切替',
    startersHeading: 'サイト一式',
    previewButton: 'プレビュー',
    applyStarterButton: 'サイトに適用',
    pagesCount: '{count} ページ',
    emptyStarters: '公式スターターが見つかりません',
  },
  pagesTab: {
    familyLabel: 'スタイル',
    searchPlaceholder: 'ページ構成を検索…',
    newPageButton: '新規ページ',
    replacePageButton: '既存ページを置換',
    previewButton: 'プレビュー',
    clampedHint: '縦長構成 · クリックして全体を表示',
    blocksCount: '{count} ブロック',
    empty: '条件に一致するページ構成がありません',
    clearFilters: '条件をクリア',
  },
  blocksTab: {
    collapseFilters: '絞り込みを閉じる',
    expandFilters: '絞り込みを開く',
    expandRow: 'すべて表示',
    collapseRow: '折りたたむ',
    familyRowLabel: 'スタイル',
    majorRowLabel: '大分類',
    fineRowLabel: '詳細分類',
    traitRowLabel: '写真の向き・枚数',
    searchRowLabel: '検索',
    allFamilies: 'すべて',
    customFamily: 'カスタム',
    favoritesChip: 'お気に入り',
    recentChip: '最近使用',
    searchPlaceholder: 'ブロック名・スタイル・レイアウトを検索…',
    hotLabel: '定番：',
    resultCount: '{count} 件',
    clearFilters: '条件をクリア',
    addToPage: 'ページに追加',
    previewButton: 'プレビュー',
    favoriteAdd: 'お気に入りに追加',
    favoriteRemove: 'お気に入り解除',
    clampedHint: '縦長レイアウト · クリックして全体を表示',
    interactiveBadge: 'インタラクティブ',
    loadMore: 'もっと見る',
    empty: '条件に一致するブロックがありません。条件を緩めるかクリアしてください。',
    hotTerms: ['ヒーロー', '組版', '分割', '年表', '詳細'],
  },
  customTab: {
    customBlocksHeading: 'サイト固有のカスタムブロック',
    customBlocksEmpty: 'このサイトにはまだカスタムブロックがありません',
    savedCompositionsHeading: '保存済みページ構成',
    savedCompositionsEmpty: '保存済みの構成はまだありません。ページ編集画面から保存できます。',
    favoritesHeading: 'お気に入り',
    favoritesEmpty: '閲覧中にハートを押すと、よく使うブロックやページ構成をここにまとめられます。',
    recentHeading: '最近使用したもの',
    recentEmpty: '最近ページに追加したテンプレートがここに表示されます。',
  },
  families: {
    'swiss-editorial': {
      name: 'スイス・エディトリアル',
      summary: '端正なグリッドと雑誌風の文字組。建築・ストリート・記録写真向け',
    },
    'soft-minimal': {
      name: 'ソフト・ミニマル',
      summary: '豊かな余白と穏やかな構成。ポートレート・静物・日常シリーズ向け',
    },
  },
  majors: {
    all: 'すべて',
    opening: '導入・タイトル',
    gallery: '写真・エディトリアル',
    narrative: 'ストーリー・動き',
    detail: '詳細・プロフィール',
  },
  majorLabels: {
    opening: '導入・タイトル',
    gallery: '写真・エディトリアル',
    narrative: 'ストーリー・動き',
    detail: '詳細・プロフィール',
  },
  fines: {
    hero: 'ヒーロー',
    opening: 'オープニング',
    titles: 'タイトル',
    gallery: 'ギャラリー',
    waterfall: 'ウォーターフォール',
    'pure-photo': '写真主体',
    'single-photo': '1枚フォーカス',
    'full-bleed': '全面表示',
    'editorial-layout': '雑誌レイアウト',
    'editorial-text': '長文テキスト',
    'editorial-utility': '索引・補助',
    curatorial: 'キュレーション',
    portfolio: 'ポートフォリオ',
    'scroll-story': 'スクロール物語',
    timeline: 'タイムライン',
    book: '写真集ブック',
    fan: '扇形展開',
    accordion: 'アコーディオン',
    compare: '前後比較',
    interactive: 'インタラクティブ',
    'spatial-lab': '空間パララックス',
    'three-craft': '立体ショーケース',
    detail: '作品詳細',
    about: 'プロフィール',
    other: 'その他',
  },
  traits: {
    any: 'すべて',
    landscape: '横写真向け',
    portrait: '縦写真向け',
    single: '1枚主役',
    multi: '複数枚グリッド',
    story: '文章・物語付き',
  },
  capacity: {
    single: '単写真',
    multi: '複数写真',
    pair: '2枚比較',
    textFocus: '写真と文章',
  },
  backToTop: '上へ戻る',
  previewModal: {
    close: 'プレビューを閉じる',
    deviceDesktop: 'PCプレビュー',
    deviceTablet: 'タブレットプレビュー',
    deviceMobile: 'スマホプレビュー',
    toneDark: 'ダーク背景に切替',
    toneLight: 'ライト背景に切替',
    sourceSample: 'サンプル写真',
    sourceSite: '自分の写真',
    variantLabel: 'バリアント',
    addToPage: 'ページに追加',
    createPage: '新規ページ',
    replacePage: '既存ページを置換',
    applyStarter: 'サイトに適用',
  },
  pagePicker: {
    titleAddBlock: '追加先のページを選択',
    titleReplaceComposition: '置き換えるページを選択',
    subtitleAddBlock: '「{name}」を選択したページの末尾に追加します。既存のブロックは残ります。',
    subtitleReplaceComposition: '選択したページの現在のブロックを「{name}」で置き換えます。',
    replaceWarning: '元のブロック構成は上書きされますが、ページタイトルと紹介文は保持されます。',
    homeBadge: 'ホーム',
    navBadge: '上部メニュー',
    standaloneBadge: '独立ページ',
    createPageAndAdd: '新規ページを作成して追加',
    emptyPages: '編集可能なページがありません。先に新規ページを作成してください。',
    applying: 'ページを更新中…',
    appliedSuccess: 'ページ「{title}」を更新しました',
    goToPage: 'このページを編集',
    nonV2Unsupported: 'このページは旧形式のため、ブロックの追加や構成の置き換えはできません。',
    close: '閉じる',
  },
  createPageModal: {
    title: '新規ページ',
    subtitle: '「{name}」を初期レイアウトとして新しいページを作成します。',
    pageTitleLabel: 'ページ名',
    pageTitlePlaceholder: '例：街角スナップシリーズ',
    defaultTitlePrefix: '新しいページ',
    slugLabel: 'URLスラッグ',
    slugHint: '半角小文字・数字・ハイフンのみ使用できます',
    slugRequired: 'URLスラッグを入力してください',
    slugInvalid: '半角小文字・数字・ハイフンのみ（先頭と末尾にハイフン不可）',
    slugDuplicate: 'このURLスラッグは既に使われています',
    slugReserved: 'システム予約語のため別の名前を入力してください',
    kindLabel: 'ページ種類',
    kindGallery: 'ギャラリーページ',
    kindAbout: 'プロフィール・連絡先',
    kindCustom: 'カスタムページ',
    incompatibleKindNotice:
      'このブロックまたは構成は専用ページ向けのため、通常ページの新規作成には使用できません。',
    placementLabel: '表示場所',
    placementNav: 'サイト上部メニューに表示',
    placementNavHint: '訪問者が上部のナビゲーションバーから直接開けます',
    placementStandalone: '上部メニューに入れない（独立ページ）',
    placementStandaloneHint: 'リンクやボタンからのみ開くページとして作成します',
    cancel: 'キャンセル',
    submit: '確定',
    creating: '作成中…',
  },
  styleSwap: {
    title: 'スタイル切替・テンプレート適用',
    tier1Tab: '配色とフォントのみ変更',
    tier1Summary: '現在のページとブロックを残したまま、配色・書体・角丸・ボタンを更新します。',
    tier2Tab: 'ブロックスタイルを切替',
    tier2Summary: '文章と写真を保持したまま、各ブロックを指定スタイルの対応版へ変換します。',
    tier3Tab: 'サイト一式テンプレートで再構成',
    tier3Summary:
      '選択したテンプレートからページ構成を一式作成します。既存ページはアーカイブされます。',
    targetFamilyLabel: '切り替え先スタイル',
    toneChoiceLabel: '背景トーン',
    toneFollowCurrent: '現在を維持',
    toneLight: 'ライトペーパー',
    toneDark: 'ダークルーム',
    starterLabel: 'サイト一式を選択',
    tier3Warning:
      '既存のページは安全にアーカイブされ、写真・作品・コレクションはそのまま残ります。いつでも元に戻せます。',
    applyThemeBtn: '確定',
    applyRemapBtn: 'スタイル切替',
    applyStarterBtn: 'サイトに適用',
    applying: '適用中…',
    cancel: 'キャンセル',
    close: '閉じる',
    doneTheme: '配色とフォントを更新しました',
    doneRemap: '{remapped} 個のブロックを新しいスタイルに切り替えました',
    keptBlocksHint: 'うち {count} 個のカスタムまたは特殊ブロックはそのまま維持しました',
    doneStarter: 'サイト一式を適用し、{created} ページを作成しました',
    reasonLabels: {
      'not-a-project': '現在のフォルダーは有効なサイトプロジェクトではありません',
      'invalid-state': '現在のサイト状態またはテンプレートが切り替え条件を満たしていません',
      'not-found': '対象のテンプレートまたはファイルが見つかりません',
      'no-compatible-block': '切り替え先スタイルに互換ブロックがありません',
    },
  },
};

export const TEMPLATE_LIBRARY_TABLES: Readonly<Record<Locale, TemplateLibraryCopy>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  en,
  ja,
};

export function getTemplateLibraryCopy(lang?: Locale): TemplateLibraryCopy {
  return pickText(TEMPLATE_LIBRARY_TABLES, lang);
}
