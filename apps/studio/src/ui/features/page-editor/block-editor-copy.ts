import type { Locale } from '../../app/messages.js';

export interface EditorCopy {
  readonly exitEdit: string;
  readonly exitEditLabel: string;
  readonly foldLeft: string;
  readonly foldRight: string;
  readonly modeEdit: string;
  readonly modeBoard: string;
  readonly previewViewportLabel: string;
  readonly deviceDesktop: string;
  readonly deviceTablet: string;
  readonly deviceMobile: string;
  readonly previewToggle: string;
  readonly undoRedoGroup: string;
  readonly undoLabel: string;
  readonly redoLabel: string;
  readonly leftPanelAria: string;
  readonly leftDrawerTitle: string;
  readonly tabPages: string;
  readonly tabOutline: string;
  readonly tabBlocks: string;
  readonly tabCollections: string;
  readonly tabBlock: string;
  readonly tabPage: string;
  readonly tabTheme: string;
  readonly navBadge: string;
  readonly orphanBadge: string;
  readonly draftBadge: string;
  readonly unsavedBadge: string;
  readonly outlineHide: string;
  readonly outlineShow: string;
  readonly outlineHiddenTag: string;
  readonly outlineEmpty: string;
  readonly outlineGoAdd: string;
  readonly detailOutlineHint: string;
  readonly familyAll: string;
  readonly familyBlackGold: string;
  readonly familySwiss: string;
  readonly familySoft: string;
  readonly familyCustom: string;
  readonly insertBlock: string;
  readonly replaceBlock: string;
  readonly previewBlock: string;
  readonly collectionsTitle: string;
  readonly collectionsManage: string;
  readonly collectionsBindCurrent: string;
  readonly collectionsTargetHint: string;
  readonly collectionsNoTargetHint: string;
  readonly collectionsBoundBadge: string;
  readonly collectionsEmpty: string;
  readonly collectionBoundNote: string;
  readonly selectBlockHint: string;
  readonly goBlocksTab: string;
  readonly goPageTab: string;
  readonly pageBasicsHeading: string;
  readonly pageInNavLabel: string;
  readonly pageInNavLocked: string;
  readonly pageAddressHeading: string;
  readonly pageChromeHeading: string;
  readonly pageHeadingLabel: string;
  readonly pageHeadingAuto: string;
  readonly pageHeadingShow: string;
  readonly pageHeadingHide: string;
  readonly headingConflictShow: string;
  readonly headingConflictConsecutive: string;
  readonly chromeNavLabel: string;
  readonly chromeFooterLabel: string;
  readonly chromeAuto: string;
  readonly chromeNeutral: string;
  readonly pageActionsHeading: string;
  readonly duplicatePageBtn: string;
  readonly duplicatePageDone: string;
  readonly duplicatePageFailed: string;
  readonly deletePageProtected: string;
  readonly themeUnavailable: string;
  readonly themeFamilyLabel: string;
  readonly themeSwapBtn: string;
  readonly newPageTitle: string;
  readonly newPageNameLabel: string;
  readonly newPageNamePlaceholder: string;
  readonly newPageKindLabel: string;
  readonly newPageKindAbout: string;
  readonly newPageKindGallery: string;
  readonly newPageKindCustom: string;
  readonly newPageAddressLabel: string;
  readonly newPageParentLabel: string;
  readonly newPageParentRoot: string;
  readonly newPageInNavLabel: string;
  readonly newPageSubmit: string;
  readonly newPageCreating: string;
  readonly tplPreviewInsert: string;
  readonly tplPreviewReplace: string;
  readonly variantCountBadge: string;
  readonly openTemplateLibrary: string;
  readonly favoritesOnly: string;
  readonly stageInsertBlock: string;
  readonly previewComposition: string;
  readonly favoriteAdd: string;
  readonly favoriteRemove: string;
}

export const EDITOR_COPY: Readonly<Record<Locale, EditorCopy>> = {
  'zh-CN': {
    exitEdit: '退出编辑',
    exitEditLabel: '退出编辑并返回项目概览',
    foldLeft: '收起/展开左侧栏',
    foldRight: '收起/展开右侧栏',
    modeEdit: '编辑视图',
    modeBoard: '动线白板',
    previewViewportLabel: '画布设备宽度',
    deviceDesktop: '桌面宽 (1200)',
    deviceTablet: '平板宽 (768)',
    deviceMobile: '手机宽 (390)',
    previewToggle: '预览模式',
    undoRedoGroup: '撤销与重做',
    undoLabel: '撤销',
    redoLabel: '重做',
    leftPanelAria: '页面与板块',
    leftDrawerTitle: '页面与板块目录',
    tabPages: '页面',
    tabOutline: '大纲',
    tabBlocks: '板块',
    tabCollections: '合集',
    tabBlock: '板块',
    tabPage: '页面',
    tabTheme: '外观',
    navBadge: '导航',
    orphanBadge: '暂无入口',
    draftBadge: '草稿',
    unsavedBadge: '未保存',
    outlineHide: '在画布中隐藏预览',
    outlineShow: '在画布中恢复显示',
    outlineHiddenTag: '已隐藏',
    outlineEmpty: '本页还没有板块，去左侧「板块」页签添加。',
    outlineGoAdd: '+ 添加板块',
    detailOutlineHint:
      '「作品详情」是全站共用的详情页版式，可在右侧「页面 / 板块」设置返回条、翻页与参数显示。',
    familyAll: '全部',
    familyBlackGold: '暗房基础',
    familySwiss: '瑞士编辑',
    familySoft: '柔弧极简',
    familyCustom: '自定义',
    insertBlock: '加到本页',
    replaceBlock: '替换',
    previewBlock: '预览',
    collectionsTitle: '站点合集',
    collectionsManage: '前往合集管理 →',
    collectionsBindCurrent: '绑定到此板块',
    collectionsTargetHint: '点击下方合集，直接关联到当前选中板块的「{slot}」。',
    collectionsNoTargetHint: '先选中带有作品或合集槽位的板块，即可在此一键关联。',
    collectionsBoundBadge: '本页已用',
    collectionsEmpty: '当前站点尚未创建合集。',
    collectionBoundNote: '已将合集「{name}」关联到当前板块',
    selectBlockHint: '在中间画布或左侧「大纲」点选任意板块，即可在这里编辑属性与内容。',
    goBlocksTab: '去挑选板块',
    goPageTab: '查看页面设置',
    pageBasicsHeading: '页面基本信息',
    pageInNavLabel: '显示在顶部导航栏',
    pageInNavLocked: '首页与详情预设页的导航状态受系统保护。',
    pageAddressHeading: '地址与层级结构',
    pageChromeHeading: '页头与页脚显示',
    pageHeadingLabel: '系统页头显示',
    pageHeadingAuto: '自动避让',
    pageHeadingShow: '强制显示',
    pageHeadingHide: '隐藏页头',
    headingConflictShow:
      '当前已设为「强制显示」系统页头，但首块本身带有开场标题区，预览时可能出现上下双标题重叠。',
    headingConflictConsecutive:
      '检测到相邻两个板块都带独立标题区，建议精简其中一块的标题以保持节奏干净。',
    chromeNavLabel: '顶部导航栏',
    chromeFooterLabel: '底部页脚栏',
    chromeAuto: '跟随全站显示',
    chromeNeutral: '极简 / 隐藏',
    pageActionsHeading: '页面操作',
    duplicatePageBtn: '复制此页面',
    duplicatePageDone: '已生成页面副本，正在跳转…',
    duplicatePageFailed: '复制页面失败，请稍后重试。',
    deletePageProtected: '首页与详情预设页受系统保护，不可删除。',
    themeUnavailable: '当前上下文未提供全站外观写入入口。',
    themeFamilyLabel: '当前风格体系',
    themeSwapBtn: '切换风格',
    newPageTitle: '新建页面',
    newPageNameLabel: '页面标题',
    newPageNamePlaceholder: '例如：毕业季专题',
    newPageKindLabel: '页面用途',
    newPageKindAbout: '关于与联系',
    newPageKindGallery: '作品展示页',
    newPageKindCustom: '自定义页面',
    newPageAddressLabel: '页面地址（英文/数字/连字符）',
    newPageParentLabel: '归属上级页面（可选）',
    newPageParentRoot: '无上级（顶层独立页面）',
    newPageInNavLabel: '显示在全站顶部导航栏',
    newPageSubmit: '创建页面',
    newPageCreating: '正在创建…',
    tplPreviewInsert: '+ 加到本页',
    tplPreviewReplace: '替换当前板块',
    variantCountBadge: '{count} 个变体',
    openTemplateLibrary: '全部模板',
    favoritesOnly: '已收藏',
    stageInsertBlock: '+ 插入板块',
    previewComposition: '预览整页版式',
    favoriteAdd: '收藏此板块',
    favoriteRemove: '取消收藏',
  },
  'zh-TW': {
    exitEdit: '結束編輯',
    exitEditLabel: '結束編輯並返回專案概覽',
    foldLeft: '收合/展開左側欄',
    foldRight: '收合/展開右側欄',
    modeEdit: '編輯檢視',
    modeBoard: '動線白板',
    previewViewportLabel: '畫布裝置寬度',
    deviceDesktop: '桌面寬 (1200)',
    deviceTablet: '平板寬 (768)',
    deviceMobile: '手機寬 (390)',
    previewToggle: '預覽模式',
    undoRedoGroup: '復原與重做',
    undoLabel: '復原',
    redoLabel: '重做',
    leftPanelAria: '頁面與板塊',
    leftDrawerTitle: '頁面與板塊目錄',
    tabPages: '頁面',
    tabOutline: '大綱',
    tabBlocks: '板塊',
    tabCollections: '合集',
    tabBlock: '板塊',
    tabPage: '頁面',
    tabTheme: '外觀',
    navBadge: '導覽',
    orphanBadge: '暫無入口',
    draftBadge: '草稿',
    unsavedBadge: '未儲存',
    outlineHide: '在畫布中隱藏預覽',
    outlineShow: '在畫布中恢復顯示',
    outlineHiddenTag: '已隱藏',
    outlineEmpty: '本頁還沒有板塊，請到左側「板塊」頁籤新增。',
    outlineGoAdd: '+ 新增板塊',
    detailOutlineHint:
      '「作品詳情」是全站共用的詳情頁版型，可在右側「頁面 / 板塊」設定返回列、翻頁與參數顯示。',
    familyAll: '全部',
    familyBlackGold: '暗房基礎',
    familySwiss: '瑞士編輯',
    familySoft: '柔弧極簡',
    familyCustom: '自訂',
    insertBlock: '加入本頁',
    replaceBlock: '替換',
    previewBlock: '預覽',
    collectionsTitle: '網站合集',
    collectionsManage: '前往合集管理 →',
    collectionsBindCurrent: '綁定至此板塊',
    collectionsTargetHint: '點擊下方合集，直接關聯到目前選中板塊的「{slot}」。',
    collectionsNoTargetHint: '先選中帶有作品或合集槽位的板塊，即可在此一鍵關聯。',
    collectionsBoundBadge: '本頁已用',
    collectionsEmpty: '目前網站尚未建立合集。',
    collectionBoundNote: '已將合集「{name}」關聯到目前板塊',
    selectBlockHint: '在中間畫布或左側「大綱」點選任意板塊，即可在此編輯屬性與內容。',
    goBlocksTab: '去挑選板塊',
    goPageTab: '檢視頁面設定',
    pageBasicsHeading: '頁面基本資訊',
    pageInNavLabel: '顯示在頂部導覽欄',
    pageInNavLocked: '首頁與詳情預設頁的導覽狀態受系統保護。',
    pageAddressHeading: '網址與層級結構',
    pageChromeHeading: '頁首與頁尾顯示',
    pageHeadingLabel: '系統頁首顯示',
    pageHeadingAuto: '自動避讓',
    pageHeadingShow: '強制顯示',
    pageHeadingHide: '隱藏頁首',
    headingConflictShow:
      '目前已設為「強制顯示」系統頁首，但首塊本身帶有開場標題區，預覽時可能出現上下雙標題重疊。',
    headingConflictConsecutive:
      '偵測到相鄰兩個板塊都帶獨立標題區，建議精簡其中一塊的標題以維持節奏乾淨。',
    chromeNavLabel: '頂部導覽欄',
    chromeFooterLabel: '底部頁尾欄',
    chromeAuto: '跟隨全站顯示',
    chromeNeutral: '極簡 / 隱藏',
    pageActionsHeading: '頁面操作',
    duplicatePageBtn: '複製此頁面',
    duplicatePageDone: '已產生頁面複本，正在跳轉…',
    duplicatePageFailed: '複製頁面失敗，請稍後重試。',
    deletePageProtected: '首頁與詳情預設頁受系統保護，不可刪除。',
    themeUnavailable: '目前上下文未提供全站外觀寫入入口。',
    themeFamilyLabel: '目前風格體系',
    themeSwapBtn: '切換風格',
    newPageTitle: '新增頁面',
    newPageNameLabel: '頁面標題',
    newPageNamePlaceholder: '例如：畢業季專題',
    newPageKindLabel: '頁面用途',
    newPageKindAbout: '關於與聯絡',
    newPageKindGallery: '作品展示頁',
    newPageKindCustom: '自訂頁面',
    newPageAddressLabel: '頁面網址（英文/數字/連字號）',
    newPageParentLabel: '歸屬上級頁面（可選）',
    newPageParentRoot: '無上級（頂層獨立頁面）',
    newPageInNavLabel: '顯示在全站頂部導覽欄',
    newPageSubmit: '建立頁面',
    newPageCreating: '正在建立…',
    tplPreviewInsert: '+ 加入本頁',
    tplPreviewReplace: '替換目前板塊',
    variantCountBadge: '{count} 個變體',
    openTemplateLibrary: '全部範本',
    favoritesOnly: '已收藏',
    stageInsertBlock: '+ 插入板塊',
    previewComposition: '預覽整頁版式',
    favoriteAdd: '收藏此板塊',
    favoriteRemove: '取消收藏',
  },
  en: {
    exitEdit: 'Exit',
    exitEditLabel: 'Exit editor to overview',
    foldLeft: 'Toggle left panel',
    foldRight: 'Toggle right inspector',
    modeEdit: 'Edit',
    modeBoard: 'Flow Board',
    previewViewportLabel: 'Preview viewport',
    deviceDesktop: 'Desktop (1200px)',
    deviceTablet: 'Tablet (768px)',
    deviceMobile: 'Mobile (390px)',
    previewToggle: 'Preview mode',
    undoRedoGroup: 'Undo and redo',
    undoLabel: 'Undo',
    redoLabel: 'Redo',
    leftPanelAria: 'Pages and blocks',
    leftDrawerTitle: 'Pages & Blocks',
    tabPages: 'Pages',
    tabOutline: 'Outline',
    tabBlocks: 'Blocks',
    tabCollections: 'Collections',
    tabBlock: 'Block',
    tabPage: 'Page',
    tabTheme: 'Theme',
    navBadge: 'Nav',
    orphanBadge: 'No entry',
    draftBadge: 'Draft',
    unsavedBadge: 'Unsaved',
    outlineHide: 'Hide in canvas preview',
    outlineShow: 'Show in canvas preview',
    outlineHiddenTag: 'Hidden in preview',
    outlineEmpty: 'No blocks yet. Add one from the Blocks tab.',
    outlineGoAdd: '+ Add Block',
    detailOutlineHint:
      'Work Detail is a shared template across the entire site. Adjust display switches in the Page / Block panel.',
    familyAll: 'All',
    familyBlackGold: 'Darkroom',
    familySwiss: 'Swiss',
    familySoft: 'Soft Minimal',
    familyCustom: 'Custom',
    insertBlock: 'Add',
    replaceBlock: 'Replace',
    previewBlock: 'Preview',
    collectionsTitle: 'Site Collections',
    collectionsManage: 'Manage collections →',
    collectionsBindCurrent: 'Bind to selected block',
    collectionsTargetHint: 'Click a collection to bind it to "{slot}".',
    collectionsNoTargetHint: 'Select a block with a works or collection slot to bind directly.',
    collectionsBoundBadge: 'Used here',
    collectionsEmpty: 'No collections yet.',
    collectionBoundNote: 'Bound "{name}" to {slot}',
    selectBlockHint: 'Select a block in the canvas or Outline tab to edit its settings.',
    goBlocksTab: 'Browse blocks',
    goPageTab: 'Page settings',
    pageBasicsHeading: 'Page Info',
    pageInNavLabel: 'Show in top navigation',
    pageInNavLocked: 'Home & detail preset navigation status is fixed.',
    pageAddressHeading: 'URL & Hierarchy',
    pageChromeHeading: 'Header & Footer',
    pageHeadingLabel: 'Page title header',
    pageHeadingAuto: 'Auto',
    pageHeadingShow: 'Show',
    pageHeadingHide: 'Hide',
    headingConflictShow:
      'Page heading is forced visible while the first block already includes an opening header.',
    headingConflictConsecutive:
      'Two adjacent blocks both include header slots — consider simplifying one.',
    chromeNavLabel: 'Top navigation bar',
    chromeFooterLabel: 'Site footer bar',
    chromeAuto: 'Follow site (Show)',
    chromeNeutral: 'Minimal / Hidden',
    pageActionsHeading: 'Page Actions',
    duplicatePageBtn: 'Duplicate Page',
    duplicatePageDone: 'Page duplicated. Open copy?',
    duplicatePageFailed: 'Could not duplicate this page.',
    deletePageProtected: 'Home and Work Detail preset pages cannot be deleted.',
    themeUnavailable: 'Site theme editing is unavailable here.',
    themeFamilyLabel: 'Current style family',
    themeSwapBtn: 'Switch style',
    newPageTitle: 'New Page',
    newPageNameLabel: 'Page Title',
    newPageNamePlaceholder: 'e.g. Autumn Series',
    newPageKindLabel: 'Page Type',
    newPageKindAbout: 'About & Contact',
    newPageKindGallery: 'Gallery Page',
    newPageKindCustom: 'Custom Page',
    newPageAddressLabel: 'URL Slug',
    newPageParentLabel: 'Parent Page (optional)',
    newPageParentRoot: 'None (Top-level)',
    newPageInNavLabel: 'Show in top navigation bar',
    newPageSubmit: 'Create Page',
    newPageCreating: 'Creating…',
    tplPreviewInsert: '+ Add to Page',
    tplPreviewReplace: 'Replace Selected Block',
    variantCountBadge: '{count} variants',
    openTemplateLibrary: 'All templates',
    favoritesOnly: 'Favorites',
    stageInsertBlock: '+ Insert block',
    previewComposition: 'Preview page layout',
    favoriteAdd: 'Save to favorites',
    favoriteRemove: 'Remove from favorites',
  },
  ja: {
    exitEdit: '編集を終了',
    exitEditLabel: '編集を終了してプロジェクト概要へ戻る',
    foldLeft: '左パネルを切り替え',
    foldRight: '右インスペクターを切り替え',
    modeEdit: '編集ビュー',
    modeBoard: 'フローボード',
    previewViewportLabel: 'プレビュー画面幅',
    deviceDesktop: 'デスクトップ (1200px)',
    deviceTablet: 'タブレット (768px)',
    deviceMobile: 'モバイル (390px)',
    previewToggle: 'プレビューモード',
    undoRedoGroup: '元に戻す・やり直し',
    undoLabel: '元に戻す',
    redoLabel: 'やり直し',
    leftPanelAria: 'ページとブロック',
    leftDrawerTitle: 'ページとブロック一覧',
    tabPages: 'ページ',
    tabOutline: 'アウトライン',
    tabBlocks: 'ブロック',
    tabCollections: 'コレクション',
    tabBlock: 'ブロック',
    tabPage: 'ページ',
    tabTheme: '外観',
    navBadge: 'ナビ',
    orphanBadge: '入口なし',
    draftBadge: '下書き',
    unsavedBadge: '未保存',
    outlineHide: 'キャンバスで非表示',
    outlineShow: 'キャンバスに再表示',
    outlineHiddenTag: '非表示',
    outlineEmpty: 'ブロックがまだありません。左側の「ブロック」タブから追加してください。',
    outlineGoAdd: '+ ブロックを追加',
    detailOutlineHint:
      '「作品詳細」はサイト全体で共有される詳細レイアウトです。右側の「ページ / ブロック」から表示を切り替えます。',
    familyAll: 'すべて',
    familyBlackGold: '暗室ベース',
    familySwiss: 'スイス編集',
    familySoft: 'ソフトミニマル',
    familyCustom: 'カスタム',
    insertBlock: '追加',
    replaceBlock: '置換',
    previewBlock: 'プレビュー',
    collectionsTitle: 'サイトコレクション',
    collectionsManage: 'コレクション管理へ →',
    collectionsBindCurrent: '選択中のブロックに紐付け',
    collectionsTargetHint: 'コレクションをクリックして「{slot}」に紐付けます。',
    collectionsNoTargetHint:
      '作品またはコレクション枠を持つブロックを選択すると直接紐付けできます。',
    collectionsBoundBadge: '使用中',
    collectionsEmpty: 'コレクションがまだありません。',
    collectionBoundNote: 'コレクション「{name}」を {slot} に紐付けました',
    selectBlockHint: 'キャンバスまたは左側の「アウトライン」からブロックを選択して編集します。',
    goBlocksTab: 'ブロックを探す',
    goPageTab: 'ページ設定へ',
    pageBasicsHeading: 'ページ基本情報',
    pageInNavLabel: 'トップナビゲーションに表示',
    pageInNavLocked: 'ホームおよび作品詳細プリセットのナビ状態は保護されています。',
    pageAddressHeading: 'URL と階層構造',
    pageChromeHeading: 'ヘッダーとフッター表示',
    pageHeadingLabel: 'ページ見出しヘッダー',
    pageHeadingAuto: '自動調整',
    pageHeadingShow: '常に表示',
    pageHeadingHide: '非表示',
    headingConflictShow:
      'ページ見出しが「常に表示」ですが、先頭ブロック自体に見出しが含まれているため二重表示になる場合があります。',
    headingConflictConsecutive:
      '隣接する 2 つのブロックがどちらも独立した見出しを持っています。片方を整理することをおすすめします。',
    chromeNavLabel: 'トップナビゲーション',
    chromeFooterLabel: 'サイトフッター',
    chromeAuto: 'サイト設定に従う',
    chromeNeutral: 'ミニマル / 非表示',
    pageActionsHeading: 'ページ操作',
    duplicatePageBtn: 'ページを複製',
    duplicatePageDone: 'ページを複製しました。開いています…',
    duplicatePageFailed: 'ページの複製に失敗しました。',
    deletePageProtected: 'ホームと作品詳細プリセットページは保護されており削除できません。',
    themeUnavailable: '現在の画面ではサイト外観の設定を行えません。',
    themeFamilyLabel: '現在のスタイル系統',
    themeSwapBtn: 'スタイル変更',
    newPageTitle: '新規ページ',
    newPageNameLabel: 'ページタイトル',
    newPageNamePlaceholder: '例：秋の写真特集',
    newPageKindLabel: 'ページ種別',
    newPageKindAbout: 'プロフィール・連絡先',
    newPageKindGallery: 'ギャラリーページ',
    newPageKindCustom: 'カスタムページ',
    newPageAddressLabel: 'URL スラッグ（英数字・ハイフン）',
    newPageParentLabel: '親ページ（任意）',
    newPageParentRoot: 'なし（最上位ページ）',
    newPageInNavLabel: 'サイトトップナビゲーションに表示',
    newPageSubmit: 'ページを作成',
    newPageCreating: '作成中…',
    tplPreviewInsert: '+ ページに追加',
    tplPreviewReplace: '選択中のブロックを置換',
    variantCountBadge: '{count} 種類',
    openTemplateLibrary: 'すべてのテンプレート',
    favoritesOnly: 'お気に入り',
    stageInsertBlock: '+ ブロックを挿入',
    previewComposition: 'ページ構成をプレビュー',
    favoriteAdd: 'お気に入りに追加',
    favoriteRemove: 'お気に入り解除',
  },
};
