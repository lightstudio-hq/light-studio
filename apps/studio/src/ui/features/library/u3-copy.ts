/**
 * U3 阶段四语文案表（zh-CN / zh-TW / en / ja）：
 * 统一管理「概览 / 照片与作品 / 导入照片 / 合集管理 / 作品精编」的界面文字。
 */
import { pickText, type Locale } from '../../app/messages.js';

export interface U3CopyBundle {
  readonly common: {
    readonly readonlyBanner: string;
    readonly saving: string;
    readonly save: string;
    readonly saved: string;
    readonly cancel: string;
    readonly close: string;
    readonly confirm: string;
    readonly searchClear: string;
    readonly untitledPhoto: string;
    readonly untitledWork: string;
    readonly noDate: string;
  };
  readonly overview: {
    readonly importPhotos: string;
    readonly editPages: string;
    readonly revealFolder: string;
    readonly openPublish: string;
    readonly changelogHeading: string;
    readonly changelogToggleOpen: string;
    readonly changelogToggleClose: string;
    readonly changelogEmpty: string;
    readonly changelogLoading: string;
    readonly changelogFailed: string;
    readonly recentViewAll: string;
    readonly bilingualLabel: string;
    readonly singleLangLabel: string;
  };
  readonly media: {
    readonly heading: string;
    readonly tabAll: string;
    readonly tabSingle: string;
    readonly tabSeries: string;
    readonly tabUnexhibited: string;
    readonly rescanExif: string;
    readonly rescanning: string;
    readonly rescanDone: string;
    readonly newSeries: string;
    readonly importAction: string;
    readonly collapseInspector: string;
    readonly expandInspector: string;
    readonly searchPlaceholder: string;
    readonly aspectAll: string;
    readonly aspectLandscape: string;
    readonly aspectPortrait: string;
    readonly aspectSquare: string;
    readonly statusAll: string;
    readonly statusVisible: string;
    readonly statusHidden: string;
    readonly viewGrid: string;
    readonly viewList: string;
    readonly selectAll: string;
    readonly clearSelection: string;
    readonly selectItemLabel: string;
    readonly kindSingle: string;
    readonly kindSeries: string;
    readonly kindSeriesCount: string;
    readonly kindUnexhibited: string;
    readonly hiddenTag: string;
    readonly dirtyTag: string;
    readonly emptyTitle: string;
    readonly emptyDesc: string;
    readonly emptyFilteredTitle: string;
    readonly emptyFilteredDesc: string;
    readonly clearFilters: string;
    readonly inspectorEmptyTitle: string;
    readonly inspectorEmptyDesc: string;
    readonly inspectorLoading: string;
    readonly zoomPhoto: string;
    readonly openDetailEditor: string;
    readonly openSeriesEditor: string;
    readonly titleLabel: string;
    readonly titleCount: string;
    readonly visibleSwitchLabel: string;
    readonly visibleOnHint: string;
    readonly visibleOffHint: string;
    readonly storyLabel: string;
    readonly storyPlaceholder: string;
    readonly assetDescLabel: string;
    readonly assetDescPlaceholder: string;
    readonly locationLabel: string;
    readonly locationPlaceholder: string;
    readonly collectionsLabel: string;
    readonly collectionsNone: string;
    readonly addToCollectionBtn: string;
    readonly seriesMembersHeading: string;
    readonly seriesMembersViewAll: string;
    readonly exhibitSingleBtn: string;
    readonly exhibitingSingle: string;
    readonly deleteWorkBtn: string;
    readonly deleteWorkConfirmTitle: string;
    readonly deleteWorkConfirmMsg: string;
    readonly deleteWorkConfirmYes: string;
    readonly techSummaryLabel: string;
    readonly techNoExif: string;
    readonly techDims: string;
    readonly techFormat: string;
    readonly techCamera: string;
    readonly techLens: string;
    readonly techSettings: string;
    readonly techDate: string;
    readonly batchSelected: string;
    readonly batchMakeSeries: string;
    readonly batchExhibitSingles: string;
    readonly batchAddToCollection: string;
    readonly batchShowWorks: string;
    readonly batchHideWorks: string;
    readonly createSeriesTitle: string;
    readonly createSeriesNameLabel: string;
    readonly createSeriesNamePlaceholder: string;
    readonly createSeriesPreviewHeading: string;
    readonly createSeriesKeepSinglesLabel: string;
    readonly createSeriesKeepSinglesHint: string;
    readonly createSeriesCollectionPreserveHint: string;
    readonly createSeriesSubmit: string;
    readonly createSeriesNeedPhoto: string;
    readonly createSeriesPartialRemoveWarn: string;
    readonly addCollectionModalTitle: string;
    readonly addCollectionChoose: string;
    readonly addCollectionEmpty: string;
    readonly addCollectionConfirm: string;
  };
  readonly importFlow: {
    readonly heading: string;
    readonly desktopLead: string;
    readonly serverLead: string;
    readonly postActionHeading: string;
    readonly postActionLibraryOnly: string;
    readonly postActionLibraryOnlyHint: string;
    readonly postActionCreateSingles: string;
    readonly postActionCreateSinglesHint: string;
    readonly postActionCreateSeries: string;
    readonly postActionCreateSeriesHint: string;
    readonly postActionSeriesTitleLabel: string;
    readonly postActionSeriesTitlePlaceholder: string;
    readonly creatingWorksProgress: string;
    readonly createdSinglesSummary: string;
    readonly createdSeriesSummary: string;
    readonly createdPartialWarning: string;
    readonly goMediaAction: string;
    readonly fileSizeRuleHint: string;
    readonly desktopFolderLabel: string;
    readonly pickFolderBtn: string;
    readonly scanFolderBtn: string;
    readonly emptySelectedWarn: string;
    readonly asideIdleHint: string;
  };
  readonly collections: {
    readonly heading: string;
    readonly newRootBtn: string;
    readonly newSubBtn: string;
    readonly newDialogTitle: string;
    readonly nameLabel: string;
    readonly namePlaceholder: string;
    readonly parentLabel: string;
    readonly parentRoot: string;
    readonly saveChangesBtn: string;
    readonly moveUp: string;
    readonly moveDown: string;
    readonly deleteBtn: string;
    readonly deleteBlockedChildren: string;
    readonly addWorksBtn: string;
    readonly emptyWorksTitle: string;
    readonly emptyWorksDesc: string;
    readonly removeWorkBtn: string;
    readonly openWorkBtn: string;
    readonly moveWorkLeft: string;
    readonly moveWorkRight: string;
    readonly workCount: string;
    readonly pickerTitle: string;
    readonly pickerTabWorks: string;
    readonly pickerTabSingles: string;
    readonly pickerTabSeries: string;
    readonly pickerSearchPlaceholder: string;
    readonly pickerAlreadyIn: string;
    readonly pickerSelectedCount: string;
    readonly pickerEmpty: string;
    readonly pickerConfirm: string;
  };
  readonly editors: {
    readonly backToMedia: string;
    readonly storySection: string;
    readonly captionLabel: string;
    readonly captionPlaceholder: string;
    readonly detailStoryLabel: string;
    readonly detailStoryPlaceholder: string;
    readonly sceneNoteLabel: string;
    readonly sceneNotePlaceholder: string;
    readonly customFieldsSection: string;
    readonly customFieldName: string;
    readonly customFieldValue: string;
    readonly customFieldAdd: string;
    readonly customFieldRemove: string;
    readonly visibilitySection: string;
    readonly visibilityOn: string;
    readonly visibilityOff: string;
    readonly usedInSeries: string;
    readonly cameraDetailsToggle: string;
    readonly addSeriesMembersBtn: string;
    readonly addSeriesMembersTitle: string;
    readonly addSeriesMembersConfirm: string;
  };
}

const ZH: U3CopyBundle = {
  common: {
    readonlyBanner: '项目只读，暂不可保存。',
    saving: '正在保存…',
    save: '保存更改',
    saved: '已保存',
    cancel: '取消',
    close: '关闭',
    confirm: '确认',
    searchClear: '清空搜索',
    untitledPhoto: '未命名照片',
    untitledWork: '未命名作品',
    noDate: '未知拍摄时间',
  },
  overview: {
    importPhotos: '导入照片',
    editPages: '编辑页面',
    revealFolder: '在文件夹中显示',
    openPublish: '发布',
    changelogHeading: '变更记录',
    changelogToggleOpen: '展开变更记录',
    changelogToggleClose: '收起变更记录',
    changelogEmpty: '还没有变更记录，保存或导入照片后会出现在这里。',
    changelogLoading: '正在读取变更记录…',
    changelogFailed: '暂时无法读取变更记录',
    recentViewAll: '查看全部照片',
    bilingualLabel: '双语站点',
    singleLangLabel: '单语站点',
  },
  media: {
    heading: '照片与作品',
    tabAll: '全部',
    tabSingle: '单图',
    tabSeries: '组照',
    tabUnexhibited: '未展出原片',
    rescanExif: '补扫参数',
    rescanning: '正在补扫相机参数…',
    rescanDone: '已扫描 {scanned} 张照片，其中 {updated} 张补全了相机参数。',
    newSeries: '新建组照',
    importAction: '导入照片',
    collapseInspector: '收起右侧详情',
    expandInspector: '展开右侧详情',
    searchPlaceholder: '搜索标题、相机型号、地点…',
    aspectAll: '全部构图',
    aspectLandscape: '横构图',
    aspectPortrait: '竖构图',
    aspectSquare: '方构图',
    statusAll: '全部状态',
    statusVisible: '公开显示',
    statusHidden: '暂不公开',
    viewGrid: '网格视图',
    viewList: '列表视图',
    selectAll: '全选当前',
    clearSelection: '取消选择',
    selectItemLabel: '选中此项',
    kindSingle: '单图',
    kindSeries: '组照',
    kindSeriesCount: '组照 · {count} 张',
    kindUnexhibited: '未展出原片',
    hiddenTag: '暂不公开',
    dirtyTag: '待检查',
    emptyTitle: '还没有照片或作品',
    emptyDesc: '先导入几张照片，再挑选喜欢的作品单张展出或编为组照。',
    emptyFilteredTitle: '没有符合当前条件的内容',
    emptyFilteredDesc: '试着切换上方的分类标签或清空搜索关键词。',
    clearFilters: '查看全部',
    inspectorEmptyTitle: '挑一张照片或作品开始整理',
    inspectorEmptyDesc: '点击左侧任意卡片，在这里改标题、写作品说明、调整公开状态或加入合集。',
    inspectorLoading: '正在读取详情…',
    zoomPhoto: '放大看图',
    openDetailEditor: '进入双栏精编',
    openSeriesEditor: '编排组照与排序',
    titleLabel: '作品标题',
    titleCount: '{count} / 20 字',
    visibleSwitchLabel: '在网站上公开显示',
    visibleOnHint: '公开中：会随所属栏目与画廊出现在导出的网站里',
    visibleOffHint: '已暂不公开：原片与文稿仍保留，但不会出现在网站画廊里',
    storyLabel: '作品说明',
    storyPlaceholder: '写一段给观众看的简介或拍摄背景…',
    assetDescLabel: '照片备注',
    assetDescPlaceholder: '写下关于这张原片的说明文字…',
    locationLabel: '拍摄地点',
    locationPlaceholder: '例如：上海外滩',
    collectionsLabel: '所属合集',
    collectionsNone: '暂未加入任何合集',
    addToCollectionBtn: '加入合集',
    seriesMembersHeading: '组照照片（共 {count} 张）',
    seriesMembersViewAll: '在双栏编辑页调整顺序与每张旁白',
    exhibitSingleBtn: '作为单图作品展出',
    exhibitingSingle: '正在新建单图…',
    deleteWorkBtn: '移出展出列表',
    deleteWorkConfirmTitle: '确认移出这件作品？',
    deleteWorkConfirmMsg: '作品信息会移入项目内的回收站，照片原片会安全保留在素材库中，不会丢失。',
    deleteWorkConfirmYes: '移出作品',
    techSummaryLabel: '文件信息',
    techNoExif: '未读取到拍摄参数',
    techDims: '尺寸',
    techFormat: '格式',
    techCamera: '相机',
    techLens: '镜头',
    techSettings: '曝光参数',
    techDate: '拍摄时间',
    batchSelected: '已选 {count} 项',
    batchMakeSeries: '编为组照',
    batchExhibitSingles: '作为单图展出',
    batchAddToCollection: '加入合集',
    batchShowWorks: '设为公开',
    batchHideWorks: '设为暂不公开',
    createSeriesTitle: '把选中的照片编为新组照',
    createSeriesNameLabel: '组照标题',
    createSeriesNamePlaceholder: '给这组作品起个名字（留空则记为「未命名组照」）',
    createSeriesPreviewHeading: '将包含以下 {count} 张照片',
    createSeriesKeepSinglesLabel: '保留原来的单图作品',
    createSeriesKeepSinglesHint: '勾选后，原来的单图作品仍会单独保留；不勾选则会合并为这件新组照。',
    createSeriesCollectionPreserveHint:
      '不保留原单图时，它们原本所在的合集也会自动把这件新组照接进去，不会从合集里掉队。',
    createSeriesSubmit: '创建组照',
    createSeriesNeedPhoto: '请至少选择 1 张包含照片的条目。',
    createSeriesPartialRemoveWarn:
      '新组照已建好并已同步合集，但有 {count} 件旧单图仍被页面直接引用，无法自动移出，请去对应页面调整。',
    addCollectionModalTitle: '加入合集',
    addCollectionChoose: '选择要加入的合集：',
    addCollectionEmpty: '还没有任何合集，可以先去「合集管理」页创建一个。',
    addCollectionConfirm: '确定加入',
  },
  importFlow: {
    heading: '导入照片',
    desktopLead: '挑选电脑文件夹里的照片加入照片库；重复照片会自动跳过。',
    serverLead:
      '把照片拖进来或点击选择文件上传到照片库（单张最大 100 MB，按 1024 进制计算；重复照片会自动跳过）。',
    postActionHeading: '导入成功后顺便怎么处理？',
    postActionLibraryOnly: '仅存入照片库，稍后自己慢慢挑',
    postActionLibraryOnlyHint: '导入的照片会先出现在「未展出原片」里，随时可以单张展出或编组照。',
    postActionCreateSingles: '导入后顺便每张新建为「单图作品」',
    postActionCreateSinglesHint: '适合已经精修筛选好的成片，入库后立即可放进页面与合集。',
    postActionCreateSeries: '导入后直接合并为一个「新组照」',
    postActionCreateSeriesHint: '适合同一场拍摄或同一主题的多张连拍，导入完一步成组。',
    postActionSeriesTitleLabel: '新组照标题',
    postActionSeriesTitlePlaceholder: '留空则记为「未命名组照」',
    creatingWorksProgress: '照片已入库，正在按你的选择建立展出作品…',
    createdSinglesSummary: '同时已为你新建了 {count} 件单图作品。',
    createdSeriesSummary: '同时已为你新建组照「{title}」（共 {count} 张）。',
    createdPartialWarning:
      '照片已全部入库，但有 {failed} 件作品未能自动新建，可在「照片与作品」里手动补建。',
    goMediaAction: '前往「照片与作品」查看',
    fileSizeRuleHint:
      '支持 JPG / PNG / WebP / TIFF / HEIC 及相机 RAW（DNG / CR2 / CR3 / NEF / ARW / RAF / ORF / RW2），单张不超过 100 MB（按 1024 进制计算）。',
    desktopFolderLabel: '待扫描的本机文件夹',
    pickFolderBtn: '浏览文件夹…',
    scanFolderBtn: '扫描文件夹里的照片',
    emptySelectedWarn: '请先勾选至少一张还没入库的新照片。',
    asideIdleHint: '尚未扫描文件夹；扫描完成后会汇总新照片、重复项与跳过统计。',
  },
  collections: {
    heading: '合集管理',
    newRootBtn: '新建合集',
    newSubBtn: '新建子合集',
    newDialogTitle: '新建合集',
    nameLabel: '合集名称',
    namePlaceholder: '例如：城市夜色、毕业展选片',
    parentLabel: '上级合集',
    parentRoot: '放在最外层（根合集）',
    saveChangesBtn: '保存设置',
    moveUp: '上移',
    moveDown: '下移',
    deleteBtn: '删除合集',
    deleteBlockedChildren: '下面还有 {count} 个子合集，请先把子合集移出后再删除。',
    addWorksBtn: '添加作品或照片',
    emptyWorksTitle: '这个合集里还没有作品',
    emptyWorksDesc: '点击右上角「添加作品或照片」，通过缩略图挑出要收进来的作品。',
    removeWorkBtn: '移出合集',
    openWorkBtn: '精编详情',
    moveWorkLeft: '向前移',
    moveWorkRight: '向后移',
    workCount: '{count} 件作品',
    pickerTitle: '挑选照片或作品放进合集',
    pickerTabWorks: '已有作品',
    pickerTabSingles: '选未展出照片建单图',
    pickerTabSeries: '选多张照片建新组照',
    pickerSearchPlaceholder: '按名称搜索…',
    pickerAlreadyIn: '已在当前合集',
    pickerSelectedCount: '已选 {count} 项',
    pickerEmpty: '没有可挑选的条目。',
    pickerConfirm: '加入当前合集',
  },
  editors: {
    backToMedia: '返回照片与作品',
    storySection: '作品文字与故事',
    captionLabel: '简短说明',
    captionPlaceholder: '简短的一两句话，适合画廊和图片下方展示…',
    detailStoryLabel: '工作台备注（仅本地留档，不随页面公开）',
    detailStoryPlaceholder:
      '记录拍摄手记、冲扫配方或私人备忘（仅保存在工作台，不会发布到公开网站页面）…',
    sceneNoteLabel: '当前照片旁白',
    sceneNotePlaceholder: '单张旁白…',
    customFieldsSection: '展览附注信息',
    customFieldName: '栏位名称（如：媒介、冲扫）',
    customFieldValue: '填写内容',
    customFieldAdd: '添加一条附注',
    customFieldRemove: '删除',
    visibilitySection: '网站公开状态',
    visibilityOn: '公开显示：会在网站作品列表和页面里呈现',
    visibilityOff: '暂不公开：保留照片与文字，但不对外展出',
    usedInSeries: '这张照片同时出现在以下组照中',
    cameraDetailsToggle: '文件与拍摄参数',
    addSeriesMembersBtn: '添加成员照片',
    addSeriesMembersTitle: '从照片库挑选照片加入这组作品',
    addSeriesMembersConfirm: '加入组照',
  },
};

const ZH_TW: U3CopyBundle = {
  common: {
    readonlyBanner: '專案唯讀，暫不可儲存。',
    saving: '正在儲存…',
    save: '儲存變更',
    saved: '已儲存',
    cancel: '取消',
    close: '關閉',
    confirm: '確認',
    searchClear: '清空搜尋',
    untitledPhoto: '未命名照片',
    untitledWork: '未命名作品',
    noDate: '未知拍攝時間',
  },
  overview: {
    importPhotos: '匯入照片',
    editPages: '編輯頁面',
    revealFolder: '在資料夾中顯示',
    openPublish: '發布',
    changelogHeading: '變更紀錄',
    changelogToggleOpen: '展開變更紀錄',
    changelogToggleClose: '收合變更紀錄',
    changelogEmpty: '還沒有變更紀錄，儲存或匯入照片後會出現在這裡。',
    changelogLoading: '正在讀取變更紀錄…',
    changelogFailed: '暫時無法讀取變更紀錄',
    recentViewAll: '檢視全部照片',
    bilingualLabel: '多語網站',
    singleLangLabel: '單語網站',
  },
  media: {
    heading: '照片與作品',
    tabAll: '全部',
    tabSingle: '單圖',
    tabSeries: '組照',
    tabUnexhibited: '未展出原片',
    rescanExif: '補掃參數',
    rescanning: '正在補掃相機參數…',
    rescanDone: '已掃描 {scanned} 張照片，其中 {updated} 張補全了相機參數。',
    newSeries: '新增組照',
    importAction: '匯入照片',
    collapseInspector: '收合右側詳情',
    expandInspector: '展開右側詳情',
    searchPlaceholder: '搜尋標題、相機型號、地點…',
    aspectAll: '全部構圖',
    aspectLandscape: '橫構圖',
    aspectPortrait: '直構圖',
    aspectSquare: '方構圖',
    statusAll: '全部狀態',
    statusVisible: '公開顯示',
    statusHidden: '暫不公開',
    viewGrid: '格狀檢視',
    viewList: '列表檢視',
    selectAll: '全選目前項目',
    clearSelection: '取消選取',
    selectItemLabel: '選取此項',
    kindSingle: '單圖',
    kindSeries: '組照',
    kindSeriesCount: '組照 · {count} 張',
    kindUnexhibited: '未展出原片',
    hiddenTag: '暫不公開',
    dirtyTag: '待檢查',
    emptyTitle: '還沒有照片或作品',
    emptyDesc: '先匯入幾張照片，再挑選喜歡的作品單張展出或編為組照。',
    emptyFilteredTitle: '沒有符合目前條件的內容',
    emptyFilteredDesc: '試著切換上方的分類標籤或清空搜尋關鍵字。',
    clearFilters: '檢視全部',
    inspectorEmptyTitle: '挑一張照片或作品開始整理',
    inspectorEmptyDesc: '點擊左側任意卡片，在這裡改標題、寫作品說明、調整公開狀態或加入合集。',
    inspectorLoading: '正在讀取詳情…',
    zoomPhoto: '放大看圖',
    openDetailEditor: '進入雙欄精編',
    openSeriesEditor: '編排組照與排序',
    titleLabel: '作品標題',
    titleCount: '{count} / 20 字',
    visibleSwitchLabel: '在網站上公開顯示',
    visibleOnHint: '公開中：會隨所屬欄目與藝廊出現在匯出的網站裡',
    visibleOffHint: '已暫不公開：原片與文稿仍保留，但不會出現在網站藝廊裡',
    storyLabel: '作品說明',
    storyPlaceholder: '寫一段給觀眾看的簡介或拍攝背景…',
    assetDescLabel: '照片備註',
    assetDescPlaceholder: '寫下關於這張原片的說明文字…',
    locationLabel: '拍攝地點',
    locationPlaceholder: '例如：台北信義區',
    collectionsLabel: '所屬合集',
    collectionsNone: '暫未加入任何合集',
    addToCollectionBtn: '加入合集',
    seriesMembersHeading: '組照照片（共 {count} 張）',
    seriesMembersViewAll: '在雙欄編輯頁調整順序與每張旁白',
    exhibitSingleBtn: '作為單圖作品展出',
    exhibitingSingle: '正在新建單圖…',
    deleteWorkBtn: '移出展出列表',
    deleteWorkConfirmTitle: '確認移出這件作品？',
    deleteWorkConfirmMsg: '作品資訊會移入專案內的回收站，照片原片會安全保留在素材庫中，不會遺失。',
    deleteWorkConfirmYes: '移出作品',
    techSummaryLabel: '檔案資訊',
    techNoExif: '未讀取到拍攝參數',
    techDims: '尺寸',
    techFormat: '格式',
    techCamera: '相機',
    techLens: '鏡頭',
    techSettings: '曝光參數',
    techDate: '拍攝時間',
    batchSelected: '已選 {count} 項',
    batchMakeSeries: '編為組照',
    batchExhibitSingles: '作為單圖展出',
    batchAddToCollection: '加入合集',
    batchShowWorks: '設為公開',
    batchHideWorks: '設為暫不公開',
    createSeriesTitle: '把選中的照片編為新組照',
    createSeriesNameLabel: '組照標題',
    createSeriesNamePlaceholder: '給這組作品起個名字（留空則記為「未命名組照」）',
    createSeriesPreviewHeading: '將包含以下 {count} 張照片',
    createSeriesKeepSinglesLabel: '保留原來的單圖作品',
    createSeriesKeepSinglesHint: '勾選後，原來的單圖作品仍會單獨保留；不勾選則會合併為這件新組照。',
    createSeriesCollectionPreserveHint:
      '不保留原單圖時，它們原本所在的合集也會自動把這件新組照接進去，不會從合集裡掉隊。',
    createSeriesSubmit: '建立組照',
    createSeriesNeedPhoto: '請至少選擇 1 張包含照片的條目。',
    createSeriesPartialRemoveWarn:
      '新組照已建好並已同步合集，但有 {count} 件舊單圖仍被頁面直接引用，無法自動移出，請去對應頁面調整。',
    addCollectionModalTitle: '加入合集',
    addCollectionChoose: '選擇要加入的合集：',
    addCollectionEmpty: '還沒有任何合集，可以先去「合集管理」頁建立一個。',
    addCollectionConfirm: '確定加入',
  },
  importFlow: {
    heading: '匯入照片',
    desktopLead: '挑選電腦資料夾裡的照片加入照片庫；重複照片會自動略過。',
    serverLead:
      '把照片拖進來或點擊選擇檔案上傳到照片庫（單張最大 100 MB，按 1024 進制計算；重複照片會自動略過）。',
    postActionHeading: '匯入成功後順便怎麼處理？',
    postActionLibraryOnly: '僅存入照片庫，稍後自己慢慢挑',
    postActionLibraryOnlyHint: '匯入的照片會先出現在「未展出原片」裡，隨時可以單張展出或編組照。',
    postActionCreateSingles: '匯入後順便每張新建為「單圖作品」',
    postActionCreateSinglesHint: '適合已經精修篩選好的成片，入庫後立即可放進頁面與合集。',
    postActionCreateSeries: '匯入後直接合併為一個「新組照」',
    postActionCreateSeriesHint: '適合同一場拍攝或同一主題的多張連拍，匯入完一步成組。',
    postActionSeriesTitleLabel: '新組照標題',
    postActionSeriesTitlePlaceholder: '留空則記為「未命名組照」',
    creatingWorksProgress: '照片已入庫，正在依你的選擇建立展出作品…',
    createdSinglesSummary: '同時已為你新建了 {count} 件單圖作品。',
    createdSeriesSummary: '同時已為你新建組照「{title}」（共 {count} 張）。',
    createdPartialWarning:
      '照片已全部入庫，但有 {failed} 件作品未能自動新建，可在「照片與作品」裡手動補建。',
    goMediaAction: '前往「照片與作品」檢視',
    fileSizeRuleHint:
      '支援 JPG / PNG / WebP / TIFF / HEIC 及相機 RAW（DNG / CR2 / CR3 / NEF / ARW / RAF / ORF / RW2），單張不超過 100 MB（按 1024 進制計算）。',
    desktopFolderLabel: '待掃描的本機資料夾',
    pickFolderBtn: '瀏覽資料夾…',
    scanFolderBtn: '掃描資料夾裡的照片',
    emptySelectedWarn: '請先勾選至少一張還沒入庫的新照片。',
    asideIdleHint: '尚未掃描資料夾；掃描完成後會彙總新照片、重複項與略過統計。',
  },
  collections: {
    heading: '合集管理',
    newRootBtn: '新增合集',
    newSubBtn: '新增子合集',
    newDialogTitle: '新增合集',
    nameLabel: '合集名稱',
    namePlaceholder: '例如：城市夜色、畢業展選片',
    parentLabel: '上級合集',
    parentRoot: '放在最外層（根合集）',
    saveChangesBtn: '儲存設定',
    moveUp: '上移',
    moveDown: '下移',
    deleteBtn: '刪除合集',
    deleteBlockedChildren: '下面還有 {count} 個子合集，請先把子合集移出後再刪除。',
    addWorksBtn: '加入作品或照片',
    emptyWorksTitle: '這個合集裡還沒有作品',
    emptyWorksDesc: '點擊右上角「加入作品或照片」，透過縮圖挑出要收進來的作品。',
    removeWorkBtn: '移出合集',
    openWorkBtn: '精編詳情',
    moveWorkLeft: '向前移',
    moveWorkRight: '向後移',
    workCount: '{count} 件作品',
    pickerTitle: '挑選照片或作品放進合集',
    pickerTabWorks: '已有作品',
    pickerTabSingles: '選未展出照片建單圖',
    pickerTabSeries: '選多張照片建新組照',
    pickerSearchPlaceholder: '依名稱搜尋…',
    pickerAlreadyIn: '已在目前合集',
    pickerSelectedCount: '已選 {count} 項',
    pickerEmpty: '沒有可挑選的條目。',
    pickerConfirm: '加入目前合集',
  },
  editors: {
    backToMedia: '返回照片與作品',
    storySection: '作品文字與故事',
    captionLabel: '簡短說明',
    captionPlaceholder: '簡短的一兩句話，適合藝廊與圖片下方展示…',
    detailStoryLabel: '工作台備註（僅本機留檔，不隨頁面公開）',
    detailStoryPlaceholder:
      '記錄拍攝手記、沖掃配方或私人備忘（僅保存在工作台，不會發布到公開網站頁面）…',
    sceneNoteLabel: '目前照片旁白',
    sceneNotePlaceholder: '單張旁白…',
    customFieldsSection: '展覽附註資訊',
    customFieldName: '欄位名稱（如：媒介、沖掃）',
    customFieldValue: '填寫內容',
    customFieldAdd: '新增一條附註',
    customFieldRemove: '刪除',
    visibilitySection: '網站公開狀態',
    visibilityOn: '公開顯示：會在網站作品列表與頁面裡呈現',
    visibilityOff: '暫不公開：保留照片與文字，但不對外展出',
    usedInSeries: '這張照片同時出現在以下組照中',
    cameraDetailsToggle: '檔案與拍攝參數',
    addSeriesMembersBtn: '加入成員照片',
    addSeriesMembersTitle: '從照片庫挑選照片加入這組作品',
    addSeriesMembersConfirm: '加入組照',
  },
};

const EN: U3CopyBundle = {
  common: {
    readonlyBanner: 'Project is read-only; saving is paused.',
    saving: 'Saving…',
    save: 'Save changes',
    saved: 'Saved',
    cancel: 'Cancel',
    close: 'Close',
    confirm: 'Confirm',
    searchClear: 'Clear search',
    untitledPhoto: 'Untitled photo',
    untitledWork: 'Untitled work',
    noDate: 'Unknown date',
  },
  overview: {
    importPhotos: 'Import photos',
    editPages: 'Edit pages',
    revealFolder: 'Show in folder',
    openPublish: 'Publish',
    changelogHeading: 'Recent activity',
    changelogToggleOpen: 'Show activity panel',
    changelogToggleClose: 'Hide activity panel',
    changelogEmpty: 'No saved changes yet. Activity appears after importing or saving.',
    changelogLoading: 'Loading activity…',
    changelogFailed: 'Could not load activity history',
    recentViewAll: 'View all photos',
    bilingualLabel: 'Multilingual',
    singleLangLabel: 'Single language',
  },
  media: {
    heading: 'Photos & Works',
    tabAll: 'All',
    tabSingle: 'Singles',
    tabSeries: 'Series',
    tabUnexhibited: 'Unexhibited',
    rescanExif: 'Rescan info',
    rescanning: 'Scanning camera info…',
    rescanDone: 'Scanned {scanned} photo(s); updated camera info for {updated}.',
    newSeries: 'New series',
    importAction: 'Import photos',
    collapseInspector: 'Collapse inspector',
    expandInspector: 'Expand inspector',
    searchPlaceholder: 'Search titles, cameras, places…',
    aspectAll: 'All ratios',
    aspectLandscape: 'Landscape',
    aspectPortrait: 'Portrait',
    aspectSquare: 'Square',
    statusAll: 'All visibility',
    statusVisible: 'Public',
    statusHidden: 'Hidden',
    viewGrid: 'Grid view',
    viewList: 'List view',
    selectAll: 'Select visible',
    clearSelection: 'Clear selection',
    selectItemLabel: 'Select item',
    kindSingle: 'Single',
    kindSeries: 'Series',
    kindSeriesCount: 'Series · {count}',
    kindUnexhibited: 'Unexhibited photo',
    hiddenTag: 'Hidden',
    dirtyTag: 'Needs check',
    emptyTitle: 'No photos or works yet',
    emptyDesc: 'Import photos first, then exhibit them as singles or group them into a series.',
    emptyFilteredTitle: 'No items match the current filters',
    emptyFilteredDesc: 'Try switching tabs above or clearing the search box.',
    clearFilters: 'Reset filters',
    inspectorEmptyTitle: 'Pick a photo or work to curate',
    inspectorEmptyDesc:
      'Click any item on the left to edit its title, story, visibility, or collections.',
    inspectorLoading: 'Loading details…',
    zoomPhoto: 'Zoom preview',
    openDetailEditor: 'Open full editor',
    openSeriesEditor: 'Edit sequence & notes',
    titleLabel: 'Title',
    titleCount: '{count} / 20 chars',
    visibleSwitchLabel: 'Show on published site',
    visibleOnHint: 'Visible: appears in site galleries and exported pages',
    visibleOffHint: 'Hidden: kept in your studio, excluded from exported pages',
    storyLabel: 'Story / caption',
    storyPlaceholder: 'Write a short caption or story for visitors…',
    assetDescLabel: 'Photo note',
    assetDescPlaceholder: 'Add a note for this photo…',
    locationLabel: 'Location',
    locationPlaceholder: 'e.g. The Bund, Shanghai',
    collectionsLabel: 'Collections',
    collectionsNone: 'Not in any collection yet',
    addToCollectionBtn: 'Add to collection',
    seriesMembersHeading: 'Series photos ({count})',
    seriesMembersViewAll: 'Reorder photos & edit scene notes in full editor',
    exhibitSingleBtn: 'Exhibit as single work',
    exhibitingSingle: 'Creating work…',
    deleteWorkBtn: 'Remove from works',
    deleteWorkConfirmTitle: 'Remove this work?',
    deleteWorkConfirmMsg:
      'The work moves to the project trash while your original photo stays safe in the library.',
    deleteWorkConfirmYes: 'Remove work',
    techSummaryLabel: 'File info',
    techNoExif: 'No camera info',
    techDims: 'Size',
    techFormat: 'Format',
    techCamera: 'Camera',
    techLens: 'Lens',
    techSettings: 'Exposure',
    techDate: 'Captured',
    batchSelected: '{count} selected',
    batchMakeSeries: 'Group as series',
    batchExhibitSingles: 'Exhibit as singles',
    batchAddToCollection: 'Add to collection',
    batchShowWorks: 'Make public',
    batchHideWorks: 'Hide from site',
    createSeriesTitle: 'Create a new series from selection',
    createSeriesNameLabel: 'Series title',
    createSeriesNamePlaceholder: 'Name this series (optional)',
    createSeriesPreviewHeading: '{count} photo(s) included',
    createSeriesKeepSinglesLabel: 'Keep existing single works',
    createSeriesKeepSinglesHint:
      'Keep standalone singles if checked, or merge them into this series when unchecked.',
    createSeriesCollectionPreserveHint:
      'When replacing singles, their collection memberships automatically transfer to this new series.',
    createSeriesSubmit: 'Create series',
    createSeriesNeedPhoto: 'Select at least one photo first.',
    createSeriesPartialRemoveWarn:
      'Series created and added to collections, but {count} old single(s) remain referenced on a page and stayed active.',
    addCollectionModalTitle: 'Add to collection',
    addCollectionChoose: 'Choose a collection:',
    addCollectionEmpty: 'No collections yet. Create one in Collections first.',
    addCollectionConfirm: 'Add now',
  },
  importFlow: {
    heading: 'Import Photos',
    desktopLead:
      'Pick a local folder on your computer; duplicate photos are automatically skipped.',
    serverLead:
      'Drop photos here or browse to upload (up to 100 MB each, 1024-based; duplicates skipped automatically).',
    postActionHeading: 'After photos are imported:',
    postActionLibraryOnly: 'Store in library only (organize later)',
    postActionLibraryOnlyHint: 'Imported photos appear under Unexhibited until you exhibit them.',
    postActionCreateSingles: 'Also create a Single Work for each imported photo',
    postActionCreateSinglesHint: 'Best when uploading finished selects ready for pages.',
    postActionCreateSeries: 'Combine all imported photos into a new Series',
    postActionCreateSeriesHint: 'Best for a shoot or set meant to live together.',
    postActionSeriesTitleLabel: 'New series title',
    postActionSeriesTitlePlaceholder: 'Optional title',
    creatingWorksProgress: 'Photos stored; creating works as requested…',
    createdSinglesSummary: 'Created {count} single work(s).',
    createdSeriesSummary: 'Created series "{title}" with {count} photo(s).',
    createdPartialWarning:
      'Photos are imported, but {failed} work(s) could not be created automatically.',
    goMediaAction: 'View in Photos & Works',
    fileSizeRuleHint:
      'Supports JPG / PNG / WebP / TIFF / HEIC and camera RAW (DNG / CR2 / CR3 / NEF / ARW / RAF / ORF / RW2), up to 100 MB per file (1024-based).',
    desktopFolderLabel: 'Local folder path',
    pickFolderBtn: 'Browse folder…',
    scanFolderBtn: 'Scan folder',
    emptySelectedWarn: 'Select at least one new photo to import.',
    asideIdleHint: 'Scan a folder to see new, duplicate, and skipped counts.',
  },
  collections: {
    heading: 'Collections',
    newRootBtn: 'New collection',
    newSubBtn: 'Add sub-collection',
    newDialogTitle: 'New collection',
    nameLabel: 'Collection name',
    namePlaceholder: 'e.g. Night Streets, Thesis Show',
    parentLabel: 'Parent collection',
    parentRoot: 'Top level (root)',
    saveChangesBtn: 'Save settings',
    moveUp: 'Move up',
    moveDown: 'Move down',
    deleteBtn: 'Delete collection',
    deleteBlockedChildren:
      'Contains {count} sub-collection(s). Move or remove them before deleting.',
    addWorksBtn: 'Add works or photos',
    emptyWorksTitle: 'No works in this collection yet',
    emptyWorksDesc: 'Use "Add works or photos" to visually pick works or photos to include.',
    removeWorkBtn: 'Remove',
    openWorkBtn: 'Full editor',
    moveWorkLeft: 'Move earlier',
    moveWorkRight: 'Move later',
    workCount: '{count} work(s)',
    pickerTitle: 'Add works or photos to collection',
    pickerTabWorks: 'Existing works',
    pickerTabSingles: 'Unexhibited as singles',
    pickerTabSeries: 'Photos as new series',
    pickerSearchPlaceholder: 'Search by title…',
    pickerAlreadyIn: 'Already here',
    pickerSelectedCount: '{count} selected',
    pickerEmpty: 'No items available.',
    pickerConfirm: 'Add to collection',
  },
  editors: {
    backToMedia: 'Back to Photos & Works',
    storySection: 'Story & captions',
    captionLabel: 'Short caption',
    captionPlaceholder: 'Brief caption for galleries…',
    detailStoryLabel: 'Studio notes (local archive only, not published)',
    detailStoryPlaceholder:
      'Record shoot notes, film recipes, or private memos (kept in Studio only; not published on site pages)…',
    sceneNoteLabel: 'Selected photo note',
    sceneNotePlaceholder: 'Photo note…',
    customFieldsSection: 'Exhibition notes',
    customFieldName: 'Label (e.g. Medium)',
    customFieldValue: 'Value',
    customFieldAdd: 'Add note row',
    customFieldRemove: 'Remove',
    visibilitySection: 'Visibility',
    visibilityOn: 'Public: included on exported site',
    visibilityOff: 'Hidden: kept in studio only',
    usedInSeries: 'Also appears in series',
    cameraDetailsToggle: 'File & camera info',
    addSeriesMembersBtn: 'Add photos',
    addSeriesMembersTitle: 'Pick photos from library to append to this series',
    addSeriesMembersConfirm: 'Add to series',
  },
};

const JA: U3CopyBundle = {
  common: {
    readonlyBanner: '読み取り専用のため保存できません。',
    saving: '保存中…',
    save: '変更を保存',
    saved: '保存済み',
    cancel: 'キャンセル',
    close: '閉じる',
    confirm: '確定',
    searchClear: '検索をクリア',
    untitledPhoto: '無題の写真',
    untitledWork: '無題の作品',
    noDate: '撮影日時不明',
  },
  overview: {
    importPhotos: '写真をインポート',
    editPages: 'ページを編集',
    revealFolder: 'フォルダーで表示',
    openPublish: 'サイトを公開',
    changelogHeading: '変更履歴',
    changelogToggleOpen: '変更履歴を開く',
    changelogToggleClose: '変更履歴を閉じる',
    changelogEmpty: '変更履歴はまだありません。保存や写真インポート後にここに記録されます。',
    changelogLoading: '変更履歴を読み込み中…',
    changelogFailed: '変更履歴を読み込めませんでした',
    recentViewAll: 'すべての写真を見る',
    bilingualLabel: '多言語サイト',
    singleLangLabel: '単一言語サイト',
  },
  media: {
    heading: '写真と作品',
    tabAll: 'すべて',
    tabSingle: '単写真',
    tabSeries: '組写真',
    tabUnexhibited: '未展示原版',
    rescanExif: 'パラメーター再取得',
    rescanning: '撮影情報をスキャン中…',
    rescanDone: '{scanned} 枚をスキャンし、{updated} 枚の撮影情報を補完しました。',
    newSeries: '新規組写真',
    importAction: '写真をインポート',
    collapseInspector: '右パネルを折りたたむ',
    expandInspector: '右パネルを展開する',
    searchPlaceholder: 'タイトル・カメラ機種・撮影地を検索…',
    aspectAll: 'すべての比率',
    aspectLandscape: '横長',
    aspectPortrait: '縦長',
    aspectSquare: 'スクエア',
    statusAll: 'すべての状態',
    statusVisible: '公開表示',
    statusHidden: '非公開',
    viewGrid: 'グリッド表示',
    viewList: 'リスト表示',
    selectAll: '表示中を全選択',
    clearSelection: '選択解除',
    selectItemLabel: 'この項目を選択',
    kindSingle: '単写真',
    kindSeries: '組写真',
    kindSeriesCount: '組写真 · {count} 枚',
    kindUnexhibited: '未展示原版',
    hiddenTag: '非公開',
    dirtyTag: '要確認',
    emptyTitle: '写真や作品がまだありません',
    emptyDesc: '先に写真をインポートしてから、単写真として展示するか組写真にまとめてください。',
    emptyFilteredTitle: '条件に一致する項目がありません',
    emptyFilteredDesc: '上のタブを切り替えるか検索ワードをクリアしてみてください。',
    clearFilters: 'すべて表示',
    inspectorEmptyTitle: '写真または作品を選んで整理を始めましょう',
    inspectorEmptyDesc:
      '左のカードをクリックすると、タイトル・解説・公開状態・コレクション所属を編集できます。',
    inspectorLoading: '詳細を読み込み中…',
    zoomPhoto: '拡大表示',
    openDetailEditor: '2 カラム詳細編集を開く',
    openSeriesEditor: '組写真の並び替えと詳細編集',
    titleLabel: '作品タイトル',
    titleCount: '{count} / 20 文字',
    visibleSwitchLabel: 'サイト上で公開表示する',
    visibleOnHint: '公開中：該当セクションやギャラリーに出力されます',
    visibleOffHint: '非公開中：原版と原稿は保持されますが公開ギャラリーには表示されません',
    storyLabel: '作品解説',
    storyPlaceholder: '鑑賞者向けの簡単な紹介文や撮影背景を入力…',
    assetDescLabel: '写真メモ',
    assetDescPlaceholder: 'この写真に関するメモを入力…',
    locationLabel: '撮影地',
    locationPlaceholder: '例：東京駅周辺',
    collectionsLabel: '所属コレクション',
    collectionsNone: 'まだどのコレクションにも未所属',
    addToCollectionBtn: 'コレクションに追加',
    seriesMembersHeading: '組写真メンバー（全 {count} 枚）',
    seriesMembersViewAll: '2 カラム編集ページで並び順と各写真の解説を編集',
    exhibitSingleBtn: '単写真作品として展示',
    exhibitingSingle: '単写真を作成中…',
    deleteWorkBtn: '展示リストから外す',
    deleteWorkConfirmTitle: 'この作品を展示から外しますか？',
    deleteWorkConfirmMsg:
      '作品情報はプロジェクト内のゴミ箱へ移動しますが、原版写真はライブラリーに安全に保持されます。',
    deleteWorkConfirmYes: '作品を外す',
    techSummaryLabel: 'ファイル情報',
    techNoExif: '撮影情報なし',
    techDims: 'サイズ',
    techFormat: '形式',
    techCamera: 'カメラ',
    techLens: 'レンズ',
    techSettings: '露出設定',
    techDate: '撮影日時',
    batchSelected: '{count} 件選択中',
    batchMakeSeries: '組写真にまとめる',
    batchExhibitSingles: '単写真として展示',
    batchAddToCollection: 'コレクションに追加',
    batchShowWorks: '公開に設定',
    batchHideWorks: '非公開に設定',
    createSeriesTitle: '選択した写真から新しい組写真を作成',
    createSeriesNameLabel: '組写真タイトル',
    createSeriesNamePlaceholder: '作品セット名を入力（空欄時は「無題の組写真」）',
    createSeriesPreviewHeading: '以下の {count} 枚が含まれます',
    createSeriesKeepSinglesLabel: '元の単写真作品もそのまま残す',
    createSeriesKeepSinglesHint:
      'チェックすると元の単写真も個別に残ります。外すとこの新しい組写真に統合されます。',
    createSeriesCollectionPreserveHint:
      '元の単写真を残さない場合でも、所属していたコレクションは自動でこの組写真に引き継がれます。',
    createSeriesSubmit: '組写真を作成',
    createSeriesNeedPhoto: '写真を含む項目を少なくとも 1 件選択してください。',
    createSeriesPartialRemoveWarn:
      '新しい組写真を作成しコレクションも同期しましたが、{count} 件の旧単写真がページから直接参照されているため残されました。対象ページで確認してください。',
    addCollectionModalTitle: 'コレクションに追加',
    addCollectionChoose: '追加先のコレクションを選択：',
    addCollectionEmpty:
      'コレクションがまだありません。先に「コレクション管理」で作成してください。',
    addCollectionConfirm: '追加を確定',
  },
  importFlow: {
    heading: '写真のインポート',
    desktopLead: 'パソコン内のフォルダーを選んで写真を取り込みます（重複写真は自動スキップ）。',
    serverLead:
      '写真をドラッグ＆ドロップまたは選択してアップロードします（1 ファイル最大 100 MB・1024 進法・重複自動スキップ）。',
    postActionHeading: '取り込み完了後の処理を選んでください',
    postActionLibraryOnly: 'ライブラリーへ保存のみ（あとで選ぶ）',
    postActionLibraryOnlyHint:
      '「未展示原版」に入り、いつでも単写真または組写真として展示できます。',
    postActionCreateSingles: '取り込んだ写真ごとに「単写真作品」も自動作成',
    postActionCreateSinglesHint:
      '仕上げ済みの写真をすぐページやコレクションへ使いたい場合に最適です。',
    postActionCreateSeries: '取り込んだ写真すべてを 1 つの「新規組写真」にまとめる',
    postActionCreateSeriesHint: '同じ撮影・テーマの連作を一度に組写真にしたい場合に便利です。',
    postActionSeriesTitleLabel: '新規組写真タイトル',
    postActionSeriesTitlePlaceholder: '空欄時は「無題の組写真」',
    creatingWorksProgress: '写真を登録しました。選択に従って作品を作成中…',
    createdSinglesSummary: 'あわせて {count} 件の単写真作品を作成しました。',
    createdSeriesSummary: 'あわせて組写真「{title}」（全 {count} 枚）を作成しました。',
    createdPartialWarning:
      '写真はすべて登録済みですが、{failed} 件の作品は自動作成できませんでした。「写真と作品」から手動作成できます。',
    goMediaAction: '「写真と作品」で確認',
    fileSizeRuleHint:
      'JPG / PNG / WebP / TIFF / HEIC およびカメラ RAW（DNG / CR2 / CR3 / NEF / ARW / RAF / ORF / RW2）に対応（1 枚最大 100 MB・1024 進法）。',
    desktopFolderLabel: 'スキャン対象のローカルフォルダー',
    pickFolderBtn: 'フォルダーを参照…',
    scanFolderBtn: 'フォルダー内の写真をスキャン',
    emptySelectedWarn: '未登録の新しい写真を少なくとも 1 枚選択してください。',
    asideIdleHint: 'フォルダーをスキャンすると新規・重複・スキップ件数の集計が表示されます。',
  },
  collections: {
    heading: 'コレクション管理',
    newRootBtn: '新規コレクション',
    newSubBtn: '子コレクション追加',
    newDialogTitle: '新規コレクション',
    nameLabel: 'コレクション名',
    namePlaceholder: '例：街の夜景、卒展セレクト',
    parentLabel: '親コレクション',
    parentRoot: '最上位（ルートコレクション）',
    saveChangesBtn: '設定を保存',
    moveUp: '上へ',
    moveDown: '下へ',
    deleteBtn: 'コレクション削除',
    deleteBlockedChildren:
      '配下に {count} 個の子コレクションがあります。先に移動または削除してください。',
    addWorksBtn: '作品または写真を追加',
    emptyWorksTitle: 'このコレクションにはまだ作品がありません',
    emptyWorksDesc: '右上の「作品または写真を追加」からサムネイルを見て作品を選べます。',
    removeWorkBtn: '外す',
    openWorkBtn: '詳細編集',
    moveWorkLeft: '前へ移動',
    moveWorkRight: '後ろへ移動',
    workCount: '{count} 作品',
    pickerTitle: 'コレクションに加える写真または作品を選択',
    pickerTabWorks: '既存作品',
    pickerTabSingles: '未展示写真から単写真作成',
    pickerTabSeries: '複数枚から新規組写真作成',
    pickerSearchPlaceholder: '名前で検索…',
    pickerAlreadyIn: '追加済み',
    pickerSelectedCount: '{count} 件選択中',
    pickerEmpty: '選択できる項目がありません。',
    pickerConfirm: 'コレクションに追加',
  },
  editors: {
    backToMedia: '写真と作品に戻る',
    storySection: '作品のテキストとストーリー',
    captionLabel: '短いキャプション',
    captionPlaceholder: 'ギャラリーや写真下部に添える 1〜2 行の解説…',
    detailStoryLabel: 'スタジオメモ（ローカル保管のみ・公開ページ非表示）',
    detailStoryPlaceholder:
      '撮影メモや現像ノートなどの控えを記入（スタジオ内のみに保存され、公開ページには表示されません）…',
    sceneNoteLabel: 'この写真のメモ',
    sceneNotePlaceholder: '写真メモ…',
    customFieldsSection: '展示メタ項目',
    customFieldName: '項目名（例：技法・現像）',
    customFieldValue: '内容を入力',
    customFieldAdd: '項目を追加',
    customFieldRemove: '削除',
    visibilitySection: 'サイト公開ステータス',
    visibilityOn: '公開表示：サイトの作品一覧とページに掲載されます',
    visibilityOff: '非公開：写真と原稿は保持し、サイトには出しません',
    usedInSeries: 'この写真が参加している組写真',
    cameraDetailsToggle: 'ファイルと撮影情報',
    addSeriesMembersBtn: '写真を追加',
    addSeriesMembersTitle: 'ライブラリーから組写真に加える写真を選択',
    addSeriesMembersConfirm: '組写真に追加',
  },
};

export const U3_COPY_TABLES: Readonly<Record<Locale, U3CopyBundle>> = {
  'zh-CN': ZH,
  'zh-TW': ZH_TW,
  en: EN,
  ja: JA,
};

export function u3Copy(lang?: Locale): U3CopyBundle {
  return pickText(U3_COPY_TABLES, lang);
}
