'use strict';

(function () {
  var THEME_STORAGE_KEY = 'psb-desktop-launcher-theme';
  var DEFAULT_LOCALE = 'zh-CN';
  var LOCALE_NATIVE_NAMES = {
    'zh-CN': '简体中文',
    'zh-TW': '繁體中文',
    en: 'English',
    ja: '日本語',
  };

  var MESSAGES = {
    'zh-CN': {
      windowTitle: 'Light Studio · 光影工坊',
      titlebarText: 'Light Studio · 光影工坊 · 新建或打开站点',
      uiLangLabel: '界面语言',
      themeToLight: '浅色界面',
      themeToDark: '深色界面',
      themeToggleTitle: '切换深浅色界面',
      asideAriaLabel: '最近站点与本地入口',
      recentHeading: '最近打开',
      recentEmpty: '暂无最近打开的站点',
      recentSearchPlaceholder: '搜索站点名称或路径',
      recentSearchAria: '搜索最近站点',
      recentNoMatch: '无匹配站点',
      recentPin: '置顶',
      recentUnpin: '取消置顶',
      recentRemove: '移除',
      openSiteDir: '打开站点目录',
      restoreFromBackup: '从备份包恢复 (.tar.gz)',
      licenseNote: 'Light Studio（光影工坊） · GNU AGPL-3.0 开源软件',
      step1Badge: '01',
      step1Heading: '选择网站起步搭配',
      step1Hint: '随时可在工作台切换，不丢照片与文字',
      starterSelectAria: '起步搭配',
      recommendedSuffix: '（默认推荐）',
      recommendedBadge: '推荐',
      previewLink: '结构与风格预览',
      step2Badge: '02',
      step2Heading: '站点信息与本地目录',
      step2Hint: '文件仅保存在本机目录',
      siteNameLabel: '网站名称',
      requiredTag: '*',
      siteNamePlaceholder: '请输入站点名称',
      siteNameEmptyErr: '请填写网站名称，不能留空（不会直接用文件夹名替代）。',
      siteNameTrailingErr: '网站名称不能以空格或英文句点结尾，请调整后再继续。',
      siteAuthorLabel: '作者署名（可选）',
      siteAuthorPlaceholder: '作者署名（选填）',
      siteLocaleLabel: '网站语言',
      bilingualLabel: '+ English',
      bilingualTitle: '同时启用英文版本',
      dirLabel: '项目存放位置',
      dirPlaceholder: '尚未选择文件夹（创建时也可再选）',
      clearDir: '清除重选',
      pickDir: '选择空文件夹',
      openExistingDir: '打开该已有站点',
      dirMissingOk: '目标文件夹尚未建立，创建时会自动新建并初始化站点。',
      dirEmptyOk: '该文件夹为空，可以安全新建摄影站点。',
      dirExistingWarn: function (siteName) {
        var suffix = siteName ? '（「' + siteName + '」）' : '';
        return '该目录里已有一个建好的摄影站点' + suffix + '，不能覆盖创建。';
      },
      dirNotDirDanger: '所选路径不是文件夹，无法在此创建站点，请改选空文件夹。',
      dirNonEmptyDanger: function (count) {
        return (
          '该目录不是空的（已有 ' +
          String(count) +
          ' 项内容），请另选空文件夹；为保护原有文件，无法在此创建。'
        );
      },
      seedSummaryLabel: '可选 · 创建时顺便导入首批照片',
      seedNoneBadge: '未添加',
      seedFilesBadge: function (count) {
        return '已选 ' + String(count) + ' 张照片';
      },
      seedDirBadge: function (count) {
        return '照片目录 · ' + String(count) + ' 张';
      },
      seedFilesSelected: function (previewNames, totalCount) {
        var tail = totalCount > 3 ? ' 等 ' + String(totalCount) + ' 张' : '';
        return '已选照片文件：' + previewNames + tail;
      },
      seedDirSelected: function (dirPath, count) {
        return '已选照片文件夹：' + dirPath + '（识别到 ' + String(count) + ' 个可导入文件）';
      },
      pickSeedFiles: '添加照片文件',
      pickSeedDir: '选择照片文件夹',
      clearSeed: '清空已选照片',
      seedNote: '支持常见图片、HEIC 与主流相机 RAW；原片留在本地，导入时自动清除 GPS 定位。',
      footerSelectedPrefix: '已选：',
      footerDirReady: '目标空文件夹已就绪',
      footerDirExisting: '目标为已有站点',
      footerDirNonEmpty: '目标文件夹非空',
      footerDirPending: '待选文件夹',
      footerSeedFiles: function (count) {
        return '附带 ' + String(count) + ' 张照片';
      },
      footerSeedDir: '附带照片目录',
      createBtnIdle: '新建站点并打开',
      createBtnBusy: '正在创建站点与历史…',
      close: '关闭',
      cancel: '取消',
      closePreviewAria: '关闭预览',
      previewPagesLabel: '初始页面结构',
      previewLookLabel: '视觉质感与排版',
      previewApply: '改用这套搭配',
      previewApplied: '当前已选用',
      restoreDialogTitle: '从备份包恢复站点',
      restoreDialogSub: '将 .tar.gz / .tgz 备份解包到空文件夹并还原历史',
      closeRestoreAria: '关闭恢复对话框',
      restoreStep1Label: '1. 选择备份包文件',
      restoreArchivePlaceholder: '尚未选择 .tar.gz 或 .tgz 备份包',
      restorePickArchive: '选择备份包',
      restoreStep2Label: '2. 恢复到哪个空文件夹',
      restoreDirPlaceholder: '尚未选择空文件夹',
      restoreDirMissingOk: '目标文件夹尚未创建，恢复时会自动新建并解包站点。',
      restoreDirEmptyOk: '目标文件夹为空，可以安全解包恢复。',
      restoreDirExistingWarn: '该文件夹里已经有摄影站点，请另选空文件夹以免覆盖。',
      restoreDirNonEmptyDanger: '所选目标不是空文件夹，请换一个空文件夹。',
      restoreSubmitIdle: '开始恢复并打开站点',
      restoreSubmitBusy: '正在校验与解包恢复…',
      bridgeNotReady: '桌面通道尚未就绪',
      canceledNote: '已取消，可以继续选择。',
      createFailedFallback: '新建站点失败',
      openFailedFallback: '打开站点失败',
      restoreFailedFallback: '从备份包恢复失败',
      listSep: '、',
      templates: {
        'swiss-editorial-portfolio': {
          name: '瑞士编排画册',
          cardDesc: '纸白细线分栏 · 刊物目录与双拼对照',
          desc: '纸白细线分栏 · 刊物目录与双拼对照。',
          pages: ['封面目录页', '刊物专栏', '双拼对照集', '作者档案与联系'],
          look: '暖纸白画布 · 建筑细线分栏 · 编目档案排版',
        },
        'soft-minimal-gallery': {
          name: '柔弧极简画廊',
          cardDesc: '暖白大片留白 · 静物画廊与原片细节',
          desc: '暖白大片留白 · 静物画廊与原片细节。',
          pages: ['画廊首页', '静态原比例瀑布流', '单作细览页', '联系与约拍'],
          look: '美术馆柔光白 · 微弧边角 · 大留白呼吸感',
        },
        'darkroom-narrative': {
          name: '暗房叙事胶片',
          cardDesc: '深墨暗房影调 · 滚屏叙事与检片剧场',
          desc: '深墨暗房影调 · 滚屏叙事与检片剧场。',
          pages: ['影调序幕', '时间轴暗房长卷', '底片检视厅', '关于与展览'],
          look: '深墨暗房影调 · 柔雾渐变转场 · 检片剧场体验',
        },
        'swiss-exhibition-chronicle': {
          name: '瑞士展陈编年',
          cardDesc: '折屏巨幕开场 · 空间长廊与时间轴',
          desc: '折屏巨幕开场 · 空间长廊与时间轴。',
          pages: ['折屏展厅入口', '空间长廊专题', '跨年时间轴', '履历与联系'],
          look: '影院深灰 · 折屏开场视窗 · 结构化编年刻度',
        },
        'soft-minimal-monograph': {
          name: '柔弧藏书画册',
          cardDesc: '大幕导览入口 · 藏书函套与光桌看片',
          desc: '大幕导览入口 · 藏书函套与光桌看片。',
          pages: ['藏书扉页导览', '主题画册目录', '光桌看片台', '出版与联系'],
          look: '柔光暖纸 · 柔和弧角按钮 · 藏书级跨页阅读节奏',
        },
        blank: {
          name: '空白站点',
          cardDesc: '仅含基本首页 · 从零搭建结构',
          desc: '仅含基本首页，从零自行搭建栏目与页面。',
          pages: ['基础首页'],
          look: '干净素底骨架 · 自由增减板块与自定义目录',
        },
      },
      styleFamilies: {
        'swiss-editorial': '瑞士杂志风',
        'soft-minimal': '柔和极简风',
      },
    },
    'zh-TW': {
      windowTitle: 'Light Studio · 光影工坊',
      titlebarText: 'Light Studio · 光影工坊 · 新建或開啟網站',
      uiLangLabel: '介面語言',
      themeToLight: '淺色介面',
      themeToDark: '深色介面',
      themeToggleTitle: '切換深淺色介面',
      asideAriaLabel: '最近網站與本機入口',
      recentHeading: '最近開啟',
      recentEmpty: '尚無最近開啟的網站',
      recentSearchPlaceholder: '搜尋網站名稱或路徑',
      recentSearchAria: '搜尋最近網站',
      recentNoMatch: '無相符網站',
      recentPin: '置頂',
      recentUnpin: '取消置頂',
      recentRemove: '移除',
      openSiteDir: '開啟網站資料夾',
      restoreFromBackup: '從備份包還原 (.tar.gz)',
      licenseNote: 'Light Studio（光影工坊） · GNU AGPL-3.0 開源軟體',
      step1Badge: '01',
      step1Heading: '選擇網站起步搭配',
      step1Hint: '隨時可在工作台切換，不遺失照片與文字',
      starterSelectAria: '起步搭配',
      recommendedSuffix: '（預設推薦）',
      recommendedBadge: '推薦',
      previewLink: '結構與風格預覽',
      step2Badge: '02',
      step2Heading: '網站資訊與本機資料夾',
      step2Hint: '檔案僅儲存在本機資料夾',
      siteNameLabel: '網站名稱',
      requiredTag: '*',
      siteNamePlaceholder: '請輸入網站名稱',
      siteNameEmptyErr: '請填寫網站名稱，不能留空（不會直接用資料夾名稱替代）。',
      siteNameTrailingErr: '網站名稱不能以空格或英文句點結尾，請調整後再繼續。',
      siteAuthorLabel: '作者署名（選填）',
      siteAuthorPlaceholder: '作者署名（選填）',
      siteLocaleLabel: '網站語言',
      bilingualLabel: '+ English',
      bilingualTitle: '同時啟用英文版本',
      dirLabel: '專案存放位置',
      dirPlaceholder: '尚未選擇資料夾（建立時也可再選）',
      clearDir: '清除重選',
      pickDir: '選擇空資料夾',
      openExistingDir: '開啟該已有網站',
      dirMissingOk: '目標資料夾尚未建立，建立時會自動新增並初始化網站。',
      dirEmptyOk: '該資料夾為空，可以安全新建攝影網站。',
      dirExistingWarn: function (siteName) {
        var suffix = siteName ? '（「' + siteName + '」）' : '';
        return '該目錄裡已有一個建好的攝影網站' + suffix + '，不能覆蓋建立。';
      },
      dirNotDirDanger: '所選路徑不是資料夾，無法在此建立網站，請改選空資料夾。',
      dirNonEmptyDanger: function (count) {
        return (
          '該目錄不是空的（已有 ' +
          String(count) +
          ' 項內容），請另選空資料夾；為保護原有檔案，無法在此建立。'
        );
      },
      seedSummaryLabel: '選填 · 建立時順便匯入首批照片',
      seedNoneBadge: '未新增',
      seedFilesBadge: function (count) {
        return '已選 ' + String(count) + ' 張照片';
      },
      seedDirBadge: function (count) {
        return '照片目錄 · ' + String(count) + ' 張';
      },
      seedFilesSelected: function (previewNames, totalCount) {
        var tail = totalCount > 3 ? ' 等 ' + String(totalCount) + ' 張' : '';
        return '已選照片檔案：' + previewNames + tail;
      },
      seedDirSelected: function (dirPath, count) {
        return '已選照片資料夾：' + dirPath + '（辨識到 ' + String(count) + ' 個可匯入檔案）';
      },
      pickSeedFiles: '新增照片檔案',
      pickSeedDir: '選擇照片資料夾',
      clearSeed: '清空已選照片',
      seedNote: '支援常見圖片、HEIC 與主流相機 RAW；原片留在本機，匯入時自動清除 GPS 定位。',
      footerSelectedPrefix: '已選：',
      footerDirReady: '目標空資料夾已就緒',
      footerDirExisting: '目標為已有網站',
      footerDirNonEmpty: '目標資料夾非空',
      footerDirPending: '待選資料夾',
      footerSeedFiles: function (count) {
        return '附帶 ' + String(count) + ' 張照片';
      },
      footerSeedDir: '附帶照片目錄',
      createBtnIdle: '新建網站並開啟',
      createBtnBusy: '正在建立網站與歷史…',
      close: '關閉',
      cancel: '取消',
      closePreviewAria: '關閉預覽',
      previewPagesLabel: '初始頁面結構',
      previewLookLabel: '視覺質感與排版',
      previewApply: '改用這套搭配',
      previewApplied: '目前已選用',
      restoreDialogTitle: '從備份包還原網站',
      restoreDialogSub: '將 .tar.gz / .tgz 備份解壓至空資料夾並還原歷史',
      closeRestoreAria: '關閉還原對話框',
      restoreStep1Label: '1. 選擇備份包檔案',
      restoreArchivePlaceholder: '尚未選擇 .tar.gz 或 .tgz 備份包',
      restorePickArchive: '選擇備份包',
      restoreStep2Label: '2. 還原到哪個空資料夾',
      restoreDirPlaceholder: '尚未選擇空資料夾',
      restoreDirMissingOk: '目標資料夾尚未建立，還原時會自動新增並解包網站。',
      restoreDirEmptyOk: '目標資料夾為空，可以安全解包還原。',
      restoreDirExistingWarn: '該資料夾裡已經有攝影網站，請另選空資料夾以免覆蓋。',
      restoreDirNonEmptyDanger: '所選目標不是空資料夾，請換一個空資料夾。',
      restoreSubmitIdle: '開始還原並開啟網站',
      restoreSubmitBusy: '正在校驗與解包還原…',
      bridgeNotReady: '桌面通道尚未就緒',
      canceledNote: '已取消，可繼續選擇',
      createFailedFallback: '新建網站失敗',
      openFailedFallback: '開啟網站失敗',
      restoreFailedFallback: '從備份包還原失敗',
      listSep: '、',
      templates: {
        'swiss-editorial-portfolio': {
          name: '瑞士編排畫冊',
          cardDesc: '紙白細線分欄 · 刊物目錄與雙拼對照',
          desc: '紙白細線分欄 · 刊物目錄與雙拼對照。',
          pages: ['封面目錄頁', '刊物專欄', '雙拼對照集', '作者檔案與聯絡'],
          look: '暖紙白畫布 · 建築細線分欄 · 編目檔案排版',
        },
        'soft-minimal-gallery': {
          name: '柔弧極簡藝廊',
          cardDesc: '暖白大片留白 · 靜物藝廊與原片細節',
          desc: '暖白大片留白 · 靜物藝廊與原片細節。',
          pages: ['藝廊首頁', '靜態原比例瀑布流', '單作細覽頁', '聯絡與約拍'],
          look: '美術館柔光白 · 微弧邊角 · 大留白呼吸感',
        },
        'darkroom-narrative': {
          name: '暗房敘事底片',
          cardDesc: '深墨暗房影調 · 捲動敘事與檢片劇場',
          desc: '深墨暗房影調 · 捲動敘事與檢片劇場。',
          pages: ['影調序幕', '時間軸暗房長卷', '底片檢視廳', '關於與展覽'],
          look: '深墨暗房影調 · 柔霧漸層轉場 · 檢片劇場體驗',
        },
        'swiss-exhibition-chronicle': {
          name: '瑞士展陳編年',
          cardDesc: '折屏巨幕開場 · 空間長廊與時間軸',
          desc: '折屏巨幕開場 · 空間長廊與時間軸。',
          pages: ['折屏展廳入口', '空間長廊專題', '跨年時間軸', '履歷與聯絡'],
          look: '影院深灰 · 折屏開場視窗 · 結構化編年刻度',
        },
        'soft-minimal-monograph': {
          name: '柔弧藏書畫冊',
          cardDesc: '大幕導覽入口 · 藏書函套與光桌看片',
          desc: '大幕導覽入口 · 藏書函套與光桌看片。',
          pages: ['藏書扉頁導覽', '主題畫冊目錄', '光桌看片台', '出版與聯絡'],
          look: '柔光暖紙 · 柔和弧角按鈕 · 藏書級跨頁閱讀節奏',
        },
        blank: {
          name: '空白網站',
          cardDesc: '僅含基本首頁 · 從零搭建結構',
          desc: '僅含基本首頁，從零自行搭建欄目與頁面。',
          pages: ['基礎首頁'],
          look: '乾淨素底骨架 · 自由增減版塊與自訂目錄',
        },
      },
      styleFamilies: {
        'swiss-editorial': '瑞士雜誌風',
        'soft-minimal': '柔和極簡風',
      },
    },
    en: {
      windowTitle: 'Light Studio',
      titlebarText: 'Light Studio · Create or Open Site',
      uiLangLabel: 'Interface language',
      themeToLight: 'Light mode',
      themeToDark: 'Dark mode',
      themeToggleTitle: 'Switch light or dark appearance',
      asideAriaLabel: 'Recent sites and local actions',
      recentHeading: 'Recent Sites',
      recentEmpty: 'No recently opened sites',
      recentSearchPlaceholder: 'Search name or path',
      recentSearchAria: 'Search recent sites',
      recentNoMatch: 'No matching sites',
      recentPin: 'Pin',
      recentUnpin: 'Unpin',
      recentRemove: 'Remove',
      openSiteDir: 'Open Site Folder',
      restoreFromBackup: 'Restore from Backup (.tar.gz)',
      licenseNote: 'Light Studio · GNU AGPL-3.0 Open Source',
      step1Badge: '01',
      step1Heading: 'Choose a Starter Kit',
      step1Hint: 'Switch kits anytime without losing photos or copy',
      starterSelectAria: 'Starter kit',
      recommendedSuffix: ' (Recommended)',
      recommendedBadge: 'Recommended',
      previewLink: 'Structure & Style Preview',
      step2Badge: '02',
      step2Heading: 'Site Details & Local Folder',
      step2Hint: 'Stored locally on your computer',
      siteNameLabel: 'Site name',
      requiredTag: '*',
      siteNamePlaceholder: 'Enter site name',
      siteNameEmptyErr: 'Please enter a site name (it will not fall back to the folder name).',
      siteNameTrailingErr:
        'Site name cannot end with a space or period. Please adjust and try again.',
      siteAuthorLabel: 'Author (optional)',
      siteAuthorPlaceholder: 'Author name (optional)',
      siteLocaleLabel: 'Site language',
      bilingualLabel: '+ English',
      bilingualTitle: 'Also enable an English version of the site',
      dirLabel: 'Project folder',
      dirPlaceholder: 'No folder selected (or choose on create)',
      clearDir: 'Clear',
      pickDir: 'Choose Empty Folder',
      openExistingDir: 'Open Existing Site',
      dirMissingOk: 'Folder does not exist yet; it will be created and initialized automatically.',
      dirEmptyOk: 'This folder is empty and ready for a new photography site.',
      dirExistingWarn: function (siteName) {
        var suffix = siteName ? ' ("' + siteName + '")' : '';
        return (
          'This folder already contains a photography site' + suffix + ' and cannot be overwritten.'
        );
      },
      dirNotDirDanger: 'Selected path is not a folder. Please choose an empty folder.',
      dirNonEmptyDanger: function (count) {
        return (
          'This folder is not empty (' +
          String(count) +
          ' item(s)). Choose an empty folder to protect existing files.'
        );
      },
      seedSummaryLabel: 'Optional · Import initial photos on create',
      seedNoneBadge: 'None',
      seedFilesBadge: function (count) {
        return String(count) + ' photo(s)';
      },
      seedDirBadge: function (count) {
        return 'Folder · ' + String(count) + ' photo(s)';
      },
      seedFilesSelected: function (previewNames, totalCount) {
        var tail = totalCount > 3 ? ' and ' + String(totalCount) + ' total' : '';
        return 'Selected photo files: ' + previewNames + tail;
      },
      seedDirSelected: function (dirPath, count) {
        return 'Selected photo folder: ' + dirPath + ' (' + String(count) + ' importable files)';
      },
      pickSeedFiles: 'Add Photo Files',
      pickSeedDir: 'Choose Photo Folder',
      clearSeed: 'Clear Selection',
      seedNote:
        'Supports common images, HEIC, and major camera RAW formats. Originals stay local with GPS stripped on import.',
      footerSelectedPrefix: 'Selected: ',
      footerDirReady: 'Empty folder ready',
      footerDirExisting: 'Existing site selected',
      footerDirNonEmpty: 'Folder not empty',
      footerDirPending: 'Folder pending',
      footerSeedFiles: function (count) {
        return String(count) + ' initial photo(s)';
      },
      footerSeedDir: 'Initial photo folder',
      createBtnIdle: 'Create Site & Open',
      createBtnBusy: 'Creating site & history…',
      close: 'Close',
      cancel: 'Cancel',
      closePreviewAria: 'Close preview',
      previewPagesLabel: 'Initial Page Structure',
      previewLookLabel: 'Visual Feel & Typography',
      previewApply: 'Use This Kit',
      previewApplied: 'Currently Selected',
      restoreDialogTitle: 'Restore Site from Backup',
      restoreDialogSub: 'Extract a .tar.gz / .tgz backup into an empty folder',
      closeRestoreAria: 'Close restore dialog',
      restoreStep1Label: '1. Choose backup archive',
      restoreArchivePlaceholder: 'No .tar.gz or .tgz backup archive selected',
      restorePickArchive: 'Choose Archive',
      restoreStep2Label: '2. Target empty folder',
      restoreDirPlaceholder: 'No empty folder selected',
      restoreDirMissingOk: 'Target folder does not exist yet; it will be created during restore.',
      restoreDirEmptyOk: 'Target folder is empty and ready for safe restore.',
      restoreDirExistingWarn: 'This folder already contains a site. Choose another empty folder.',
      restoreDirNonEmptyDanger: 'Target folder is not empty. Choose an empty folder.',
      restoreSubmitIdle: 'Restore & Open Site',
      restoreSubmitBusy: 'Validating & extracting backup…',
      bridgeNotReady: 'Desktop bridge is not ready yet',
      canceledNote: 'Canceled — keep editing or pick another folder',
      createFailedFallback: 'Failed to create site',
      openFailedFallback: 'Failed to open site',
      restoreFailedFallback: 'Failed to restore from backup archive',
      listSep: ', ',
      templates: {
        'swiss-editorial-portfolio': {
          name: 'Swiss Editorial Folio',
          cardDesc: 'Paper-white rules · Catalog & paired plates',
          desc: 'Paper-white rules with publication index and paired spreads.',
          pages: ['Cover Index', 'Editorial Essays', 'Paired Plates', 'Profile & Contact'],
          look: 'Warm paper canvas · Architectural hairline rules · Catalog typography',
        },
        'soft-minimal-gallery': {
          name: 'Soft Minimal Gallery',
          cardDesc: 'Warm whitespace · Still-life & detail view',
          desc: 'Generous warm gallery whitespace with full-frame still-life and detail pages.',
          pages: ['Gallery Home', 'Aspect-Ratio Grid', 'Work Detail', 'Contact & Commissions'],
          look: 'Museum warm white · Soft corners · Breathing whitespace',
        },
        'darkroom-narrative': {
          name: 'Darkroom Narrative',
          cardDesc: 'Deep charcoal film · Story & light-table',
          desc: 'Deep darkroom tones with scrolling visual narrative and inspection theater.',
          pages: ['Darkroom Prologue', 'Timeline Scroll', 'Light Table', 'About & Exhibitions'],
          look: 'Deep charcoal film tones · Soft fog transitions · Theater inspection view',
        },
        'swiss-exhibition-chronicle': {
          name: 'Swiss Exhibition Chronicle',
          cardDesc: 'Split fold cover · Corridor & timeline',
          desc: 'Split-fold hero opening into spatial corridors and chronological archive.',
          pages: ['Split-Fold Entrance', 'Spatial Corridor', 'Chronicle Timeline', 'CV & Contact'],
          look: 'Cinema slate · Split viewport intro · Structured chronological ticks',
        },
        'soft-minimal-monograph': {
          name: 'Soft Minimal Monograph',
          cardDesc: 'Grand curtain · Slipcase & light table',
          desc: 'Curtain entrance with monograph slipcase spreads and light-table viewer.',
          pages: ['Monograph Frontispiece', 'Book Index', 'Light Table', 'Publications & Contact'],
          look: 'Soft warm paper · Soft-corner controls · Book-spread reading cadence',
        },
        blank: {
          name: 'Blank Site',
          cardDesc: 'Home skeleton only · Build from scratch',
          desc: 'Minimal home skeleton to structure pages and collections your own way.',
          pages: ['Basic Home'],
          look: 'Clean neutral frame · Build sections and custom navigation freely',
        },
      },
      styleFamilies: {
        'swiss-editorial': 'Swiss Editorial',
        'soft-minimal': 'Soft Minimal',
      },
    },
    ja: {
      windowTitle: 'Light Studio',
      titlebarText: 'Light Studio · 新規作成またはサイトを開く',
      uiLangLabel: '表示言語',
      themeToLight: 'ライト表示',
      themeToDark: 'ダーク表示',
      themeToggleTitle: 'ライト / ダーク外観を切り替え',
      asideAriaLabel: '最近のサイトとローカル操作',
      recentHeading: '最近のサイト',
      recentEmpty: '最近開いたサイトはありません',
      recentSearchPlaceholder: 'サイト名またはパスを検索',
      recentSearchAria: '最近のサイトを検索',
      recentNoMatch: '一致するサイトはありません',
      recentPin: '固定',
      recentUnpin: '固定解除',
      recentRemove: '削除',
      openSiteDir: 'サイトフォルダーを開く',
      restoreFromBackup: 'バックアップから復元 (.tar.gz)',
      licenseNote: 'Light Studio · GNU AGPL-3.0 オープンソース',
      step1Badge: '01',
      step1Heading: 'スターターテンプレートを選択',
      step1Hint: '作業中でも写真や文章を保ったまま切替可能',
      starterSelectAria: 'スターターテンプレート',
      recommendedSuffix: '（おすすめ）',
      recommendedBadge: 'おすすめ',
      previewLink: '構成とスタイルを見る',
      step2Badge: '02',
      step2Heading: 'サイト情報と保存フォルダー',
      step2Hint: 'ローカルフォルダーのみに保存',
      siteNameLabel: 'サイト名',
      requiredTag: '*',
      siteNamePlaceholder: 'サイト名を入力',
      siteNameEmptyErr: 'サイト名を入力してください（フォルダー名で自動代用されません）。',
      siteNameTrailingErr: 'サイト名の末尾に空白やピリオドは使えません。修正してください。',
      siteAuthorLabel: '作者名（任意）',
      siteAuthorPlaceholder: '作者名（任意）',
      siteLocaleLabel: 'サイト言語',
      bilingualLabel: '+ 英語を追加',
      bilingualTitle: '英語版も同時に有効化する',
      dirLabel: 'プロジェクト保存先',
      dirPlaceholder: '未選択（作成時に選択も可）',
      clearDir: 'クリア',
      pickDir: '空のフォルダーを選択',
      openExistingDir: 'この既存サイトを開く',
      dirMissingOk: 'フォルダーはまだありません。作成時に自動で新規作成して初期化します。',
      dirEmptyOk: 'このフォルダーは空です。安全に写真サイトを作成できます。',
      dirExistingWarn: function (siteName) {
        var suffix = siteName ? '（「' + siteName + '」）' : '';
        return 'このフォルダーには既存の写真サイト' + suffix + 'があるため上書きできません。';
      },
      dirNotDirDanger:
        '選択されたパスはフォルダーではありません。空のフォルダーを選び直してください。',
      dirNonEmptyDanger: function (count) {
        return (
          'このフォルダーは空ではありません（' +
          String(count) +
          ' 件の項目があります）。既存ファイルを保護するため別の空フォルダーを選択してください。'
        );
      },
      seedSummaryLabel: '任意 · 作成時に最初の写真を取り込む',
      seedNoneBadge: '未追加',
      seedFilesBadge: function (count) {
        return String(count) + ' 枚選択済み';
      },
      seedDirBadge: function (count) {
        return '写真フォルダー · ' + String(count) + ' 枚';
      },
      seedFilesSelected: function (previewNames, totalCount) {
        var tail = totalCount > 3 ? ' ほか計 ' + String(totalCount) + ' 枚' : '';
        return '選択した写真ファイル：' + previewNames + tail;
      },
      seedDirSelected: function (dirPath, count) {
        return '選択した写真フォルダー：' + dirPath + '（' + String(count) + ' 件の取り込み対象）';
      },
      pickSeedFiles: '写真ファイルを追加',
      pickSeedDir: '写真フォルダーを選択',
      clearSeed: '選択をクリア',
      seedNote:
        '一般的な画像・HEIC・主要カメラ RAW に対応。原板はローカルに保持し、GPS 位置情報は取り込み時に自動で削除します。',
      footerSelectedPrefix: '選択中：',
      footerDirReady: '空フォルダー準備完了',
      footerDirExisting: '既存サイトを指定中',
      footerDirNonEmpty: 'フォルダーが空ではありません',
      footerDirPending: 'フォルダー未選択',
      footerSeedFiles: function (count) {
        return String(count) + ' 枚の写真付き';
      },
      footerSeedDir: '写真フォルダー付き',
      createBtnIdle: 'サイトを作成して開く',
      createBtnBusy: 'サイトと履歴を作成中…',
      close: '閉じる',
      cancel: 'キャンセル',
      closePreviewAria: 'プレビューを閉じる',
      previewPagesLabel: '初期ページ構成',
      previewLookLabel: '質感とタイポグラフィ',
      previewApply: 'このテンプレートを使う',
      previewApplied: '現在選択中',
      restoreDialogTitle: 'バックアップからサイトを復元',
      restoreDialogSub: '.tar.gz / .tgz バックアップを空フォルダーへ復元',
      closeRestoreAria: '復元ダイアログを閉じる',
      restoreStep1Label: '1. バックアップファイルを選択',
      restoreArchivePlaceholder: '.tar.gz または .tgz バックアップが未選択です',
      restorePickArchive: 'バックアップを選択',
      restoreStep2Label: '2. 復元先の空フォルダー',
      restoreDirPlaceholder: '復元先フォルダー未選択',
      restoreDirMissingOk: 'フォルダーはまだありません。復元時に自動作成して展開します。',
      restoreDirEmptyOk: '空のフォルダーです。安全に復元できます。',
      restoreDirExistingWarn:
        'このフォルダーには既存のサイトがあります。別の空フォルダーを選択してください。',
      restoreDirNonEmptyDanger:
        '選択したフォルダーは空ではありません。空のフォルダーを選択してください。',
      restoreSubmitIdle: '復元してサイトを開く',
      restoreSubmitBusy: '検証と展開を実行中…',
      bridgeNotReady: 'デスクトップブリッジの準備ができていません',
      canceledNote: 'キャンセルしました。引き続き選択できます',
      createFailedFallback: 'サイトの作成に失敗しました',
      openFailedFallback: 'サイトを開けませんでした',
      restoreFailedFallback: 'バックアップからの復元に失敗しました',
      listSep: '、',
      templates: {
        'swiss-editorial-portfolio': {
          name: 'スイス編集写真集',
          cardDesc: '紙白の罫線レイアウト · 目録と見開き対照',
          desc: '紙白の細線カラムと刊行目録・見開き対照レイアウト。',
          pages: ['表紙目録', '特集コラム', '見開き対照集', '作家プロフィールと連絡先'],
          look: '温かな紙白キャンバス · 建築的な細線分割 · アーカイブ組版',
        },
        'soft-minimal-gallery': {
          name: 'ソフトミニマルギャラリー',
          cardDesc: '柔らかな余白 · 静物展示と作品詳細',
          desc: '美術館のような柔らかな余白と原板比率を生かした詳細ビュー。',
          pages: ['ギャラリーホーム', '原板比率グリッド', '作品詳細', '連絡先と撮影依頼'],
          look: '柔光ホワイト · やわらかな角丸 · 呼吸する余白設計',
        },
        'darkroom-narrative': {
          name: '暗室フィルムストーリー',
          cardDesc: '深墨トーン · スクロール物語と検片台',
          desc: '深墨トーンの暗室空間で綴るスクロール物語と検片ビュー。',
          pages: ['暗室プロローグ', '時系列スクロール', 'ライトテーブル', '概要と展示歴'],
          look: '深墨暗室トーン · 柔霧グラデーション · 検片シアター体験',
        },
        'swiss-exhibition-chronicle': {
          name: 'スイス展示クロニクル',
          cardDesc: 'スプリット大画面 · 展示回廊と年表',
          desc: 'スプリットカバーから空間回廊と年表アーカイブへ展開します。',
          pages: ['スプリット展示入口', '空間回廊特集', '年代別タイムライン', '略歴と連絡先'],
          look: 'シネマスレート · 折屏イントロ · 構造化された年表目盛り',
        },
        'soft-minimal-monograph': {
          name: 'ソフトミニマルモノグラフ',
          cardDesc: '大幕イントロ · 帙入り画集と検片台',
          desc: '大幕イントロから書籍風の見開きとライトテーブル鑑賞へ導きます。',
          pages: ['扉ページ案内', 'テーマ画集目録', 'ライトテーブル', '出版情報と連絡先'],
          look: '柔光和紙トーン · やわらかな角丸ボタン · 画集らしい見開きリズム',
        },
        blank: {
          name: '空のサイト',
          cardDesc: '基本ホームのみ · ゼロから構成',
          desc: '基本のホーム骨格のみ。自由な構成でページを組み立てられます。',
          pages: ['基本ホーム'],
          look: 'クリーンな素地フレーム · 自由にセクションと構成を追加',
        },
      },
      styleFamilies: {
        'swiss-editorial': 'スイス・エディトリアル',
        'soft-minimal': 'ソフト・ミニマル',
      },
    },
  };

  function negotiateLocale(raw) {
    if (typeof raw !== 'string') {
      return null;
    }
    var normalized = raw.trim().replace(/_/g, '-').toLowerCase();
    if (!normalized) {
      return null;
    }
    if (
      normalized === 'zh-tw' ||
      normalized === 'zh-hk' ||
      normalized === 'zh-mo' ||
      normalized === 'zh-hant' ||
      normalized.indexOf('zh-hant-') === 0
    ) {
      return 'zh-TW';
    }
    if (
      normalized === 'zh' ||
      normalized === 'zh-cn' ||
      normalized === 'zh-sg' ||
      normalized === 'zh-hans' ||
      normalized.indexOf('zh-hans-') === 0 ||
      normalized.indexOf('zh-') === 0
    ) {
      return 'zh-CN';
    }
    if (normalized === 'en' || normalized.indexOf('en-') === 0) {
      return 'en';
    }
    if (normalized === 'ja' || normalized.indexOf('ja-') === 0) {
      return 'ja';
    }
    return null;
  }

  function resolveInitialLocale() {
    var b = bridge();
    if (b && typeof b.getUiLanguage === 'function') {
      try {
        var fromBridge = negotiateLocale(b.getUiLanguage());
        if (fromBridge) {
          return fromBridge;
        }
      } catch {
        // ignore bridge sync error
      }
    }
    try {
      var fromQuery = negotiateLocale(new URLSearchParams(window.location.search).get('lang'));
      if (fromQuery) {
        return fromQuery;
      }
    } catch {
      // ignore invalid URL
    }
    if (typeof navigator !== 'undefined') {
      var list = Array.isArray(navigator.languages) ? navigator.languages : [navigator.language];
      for (var i = 0; i < list.length; i += 1) {
        var matched = negotiateLocale(list[i]);
        if (matched) {
          return matched;
        }
      }
    }
    return DEFAULT_LOCALE;
  }

  var createForm = document.getElementById('create-form');
  var createBtn = document.getElementById('create');
  var openBtn = document.getElementById('open');
  var openLabel = document.getElementById('open-label');
  var restoreOpenBtn = document.getElementById('restore');
  var restoreLabel = document.getElementById('restore-label');
  var launcherLicenseNote = document.getElementById('launcher-license-note');
  var themeToggleBtn = document.getElementById('theme-toggle');
  var themeToggleLabel = document.getElementById('theme-toggle-label');
  var themeToggleIconPath = document.getElementById('theme-toggle-icon-path');
  var PH_SUN_PATH =
    'M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-16,0a48,48,0,1,0-48,48A48.05,48.05,0,0,0,176,128ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z';
  var PH_MOON_PATH =
    'M233.54,142.23a8,8,0,0,0-8-2,88.08,88.08,0,0,1-109.8-109.8,8,8,0,0,0-10-10,104.84,104.84,0,0,0-52.91,37A104,104,0,0,0,136,224a103.09,103.09,0,0,0,62.52-20.88,104.84,104.84,0,0,0,37-52.91A8,8,0,0,0,233.54,142.23ZM188.9,190.34A88,88,0,0,1,65.66,67.11a89,89,0,0,1,31.4-26A106,106,0,0,0,96,56,104.11,104.11,0,0,0,200,160a106,106,0,0,0,14.92-1.06A89,89,0,0,1,188.9,190.34Z';
  var PH_PIN_REGULAR_PATH =
    'M235.32,81.37,174.63,20.69a16,16,0,0,0-22.63,0L98.37,74.49c-10.66-3.34-35-7.37-60.4,13.14a16,16,0,0,0-1.29,23.78L85,159.71,42.34,202.34a8,8,0,0,0,11.32,11.32L96.29,171l48.29,48.29A16,16,0,0,0,155.9,224c.38,0,.75,0,1.13,0a15.93,15.93,0,0,0,11.64-6.33c19.64-26.1,17.75-47.32,13.19-60L235.33,104A16,16,0,0,0,235.32,81.37ZM224,92.69h0l-57.27,57.46a8,8,0,0,0-1.49,9.22c9.46,18.93-1.8,38.59-9.34,48.62L48,100.08c12.08-9.74,23.64-12.31,32.48-12.31A40.13,40.13,0,0,1,96.81,91a8,8,0,0,0,9.25-1.51L163.32,32,224,92.68Z';
  var PH_PIN_FILL_PATH =
    'M235.33,104l-53.47,53.65c4.56,12.67,6.45,33.89-13.19,60A15.93,15.93,0,0,1,157,224c-.38,0-.75,0-1.13,0a16,16,0,0,1-11.32-4.69L96.29,171,53.66,213.66a8,8,0,0,1-11.32-11.32L85,159.71l-48.3-48.3A16,16,0,0,1,38,87.63c25.42-20.51,49.75-16.48,60.4-13.14L152,20.7a16,16,0,0,1,22.63,0l60.69,60.68A16,16,0,0,1,235.33,104Z';
  var PH_X_PATH =
    'M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z';

  function syncThemeToggleButton(theme, m) {
    if (!themeToggleBtn) {
      return;
    }
    var isLight = theme === 'light';
    var labelText = isLight ? m.themeToDark : m.themeToLight;
    if (themeToggleLabel) {
      themeToggleLabel.textContent = labelText;
    } else {
      themeToggleBtn.textContent = labelText;
    }
    if (themeToggleIconPath) {
      themeToggleIconPath.setAttribute('d', isLight ? PH_MOON_PATH : PH_SUN_PATH);
    }
    themeToggleBtn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    themeToggleBtn.setAttribute('aria-label', labelText);
    themeToggleBtn.title = m.themeToggleTitle;
  }

  var uiLangSelect = document.getElementById('ui-lang-select');
  var uiLangSegGroup = document.querySelector('.np-ui-lang-seg');
  var uiLangSegIndicator = uiLangSegGroup
    ? uiLangSegGroup.querySelector('.np-seg-indicator')
    : null;
  var uiLangButtons = Array.prototype.slice.call(document.querySelectorAll('[data-ui-locale]'));
  var titlebarText = document.getElementById('titlebar-text');
  var launcherAside = document.getElementById('launcher-aside');
  var recentHeading = document.getElementById('recent-heading');

  var step1Badge = document.getElementById('step1-badge');
  var step1Heading = document.getElementById('step1-heading');
  var step1Hint = document.getElementById('step1-hint');
  var step2Badge = document.getElementById('step2-badge');
  var step2Heading = document.getElementById('step2-heading');
  var step2Hint = document.getElementById('step2-hint');

  var templateSelect = document.getElementById('site-template');
  var templateCards = Array.prototype.slice.call(document.querySelectorAll('.np-tpl-card'));
  var previewButtons = Array.prototype.slice.call(
    document.querySelectorAll('[data-preview-template]'),
  );

  var siteNameLabel = document.getElementById('site-name-label');
  var siteNameReq = document.getElementById('site-name-req');
  var siteNameInput = document.getElementById('site-name');
  var siteNameError = document.getElementById('site-name-error');
  var siteAuthorLabel = document.getElementById('site-author-label');
  var siteAuthorInput = document.getElementById('site-author');
  var localeLabel = document.getElementById('locale-label');
  var siteSourceLocaleSelect = document.getElementById('site-source-locale');
  var localeSegGroup = document.querySelector('.np-locale-seg');
  var localeSegIndicator = localeSegGroup
    ? localeSegGroup.querySelector('.np-seg-indicator')
    : null;
  var siteLocaleButtons = Array.prototype.slice.call(
    document.querySelectorAll('[data-site-locale]'),
  );
  var siteBilingualBtn = document.getElementById('site-bilingual-btn');
  var siteBilingualLabel = document.getElementById('site-bilingual-label');

  var dirLabel = document.getElementById('dir-label');
  var pickDirBtn = document.getElementById('pick-dir');
  var clearDirBtn = document.getElementById('clear-dir');
  var dirPathDisplay = document.getElementById('dir-path-display');
  var dirStatusEl = document.getElementById('dir-status');
  var dirStatusText = document.getElementById('dir-status-text');
  var openExistingDirBtn = document.getElementById('open-existing-dir');

  var seedSummaryLabel = document.getElementById('seed-summary-label');
  var pickSeedFilesBtn = document.getElementById('pick-seed-files');
  var pickSeedDirBtn = document.getElementById('pick-seed-dir');
  var clearSeedBtn = document.getElementById('clear-seed');
  var seedSummaryBadge = document.getElementById('seed-summary-badge');
  var seedSelectedInfo = document.getElementById('seed-selected-info');
  var seedNoteEl = document.getElementById('seed-note');

  var statusEl = document.getElementById('status');
  var cancelNoteEl = document.getElementById('cancel-note');
  var footerSummary = document.getElementById('footer-summary');
  var recentList = document.getElementById('recent-list');
  var recentEmpty = document.getElementById('recent-empty');
  var recentSearchInput = document.getElementById('recent-search');

  var previewDialog = document.getElementById('tpl-preview-dialog');
  var previewTitle = document.getElementById('tpl-preview-title');
  var previewDesc = document.getElementById('tpl-preview-desc');
  var previewPagesLabel = document.getElementById('tpl-preview-pages-label');
  var previewPages = document.getElementById('tpl-preview-pages');
  var previewLookLabel = document.getElementById('tpl-preview-look-label');
  var previewLook = document.getElementById('tpl-preview-look');
  var previewApplyBtn = document.getElementById('tpl-preview-apply');
  var previewCloseBtn = document.getElementById('tpl-preview-close');

  var restoreDialog = document.getElementById('restore-dialog');
  var restoreDialogTitle = document.getElementById('restore-dialog-title');
  var restoreDialogSub = document.getElementById('restore-dialog-sub');
  var restoreCloseBtn = document.getElementById('restore-close');
  var restoreCancelBtn = document.getElementById('restore-cancel');
  var restoreStep1Label = document.getElementById('restore-step1-label');
  var restorePickArchiveBtn = document.getElementById('restore-pick-archive');
  var restoreArchiveLabel = document.getElementById('restore-archive-label');
  var restoreStep2Label = document.getElementById('restore-step2-label');
  var restorePickDirBtn = document.getElementById('restore-pick-dir');
  var restoreDirLabel = document.getElementById('restore-dir-label');
  var restoreDirStatus = document.getElementById('restore-dir-status');
  var restoreErrorEl = document.getElementById('restore-error');
  var restoreSubmitBtn = document.getElementById('restore-submit');

  var activeLocale = DEFAULT_LOCALE;
  var busy = false;
  var busyAction = '';
  var pickingDialog = false;
  var cleanupCallbacks = [];
  var cleanedUp = false;
  var selectedTemplate = (templateSelect && templateSelect.value) || 'swiss-editorial-portfolio';
  var selectedSourceLocale = DEFAULT_LOCALE;
  var bilingualEnglish = false;
  var siteLocaleTouched = false;
  var pickedDir = null;
  var dirInspection = null;
  var seedState = { mode: 'none', dir: null, files: [] };
  var previewingTemplateId = selectedTemplate;
  var restoreState = {
    archivePath: null,
    archiveName: null,
    archiveBytes: null,
    archiveMtime: null,
    targetRoot: null,
    dirInspection: null,
  };
  var nameTouched = false;
  var cachedRecentEntries = [];
  var recentRequestSeq = 0;
  var recentSearchQuery = '';
  var lastFeedback = null;
  var lastPreviewTrigger = null;
  var lastRestoreTrigger = null;

  function bridge() {
    return window.psbDesktop || null;
  }

  function msg() {
    return MESSAGES[activeLocale] || MESSAGES[DEFAULT_LOCALE];
  }

  function setText(el, text) {
    if (el) {
      el.textContent = text;
    }
  }

  function applyTheme(theme, options) {
    var m = msg();
    var normalized = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', normalized);
    syncThemeToggleButton(normalized, m);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // ignore storage failure
    }
    var notifyDesktop = !options || options.notifyDesktop !== false;
    var b = bridge();
    if (notifyDesktop && b && typeof b.setWindowTheme === 'function') {
      try {
        void Promise.resolve(b.setWindowTheme(normalized)).catch(function () {});
      } catch {
        // ignore bridge error
      }
    }
  }

  function initTheme() {
    var fromQuery = null;
    try {
      var rawQuery = new URLSearchParams(window.location.search).get('theme');
      if (rawQuery === 'light' || rawQuery === 'dark') {
        fromQuery = rawQuery;
      }
    } catch {
      fromQuery = null;
    }
    if (fromQuery) {
      applyTheme(fromQuery, { notifyDesktop: false });
      return;
    }
    var stored = 'dark';
    try {
      if (window.localStorage.getItem(THEME_STORAGE_KEY) === 'light') {
        stored = 'light';
      }
    } catch {
      stored = 'dark';
    }
    applyTheme(stored, { notifyDesktop: true });
  }

  function renderFeedback() {
    var m = msg();
    if (!lastFeedback) {
      if (cancelNoteEl) {
        cancelNoteEl.hidden = true;
        cancelNoteEl.textContent = '';
      }
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = '';
      }
      return;
    }
    var text = lastFeedback.key ? m[lastFeedback.key] || '' : lastFeedback.text || '';
    if (lastFeedback.kind === 'cancel') {
      if (statusEl) {
        statusEl.hidden = true;
        statusEl.textContent = '';
      }
      if (cancelNoteEl) {
        cancelNoteEl.hidden = !text;
        cancelNoteEl.textContent = text;
      }
      return;
    }
    if (cancelNoteEl) {
      cancelNoteEl.hidden = true;
      cancelNoteEl.textContent = '';
    }
    if (statusEl) {
      statusEl.hidden = !text;
      statusEl.textContent = text;
    }
  }

  function showStatus(text) {
    lastFeedback = text ? { kind: 'error', text: text } : null;
    renderFeedback();
  }

  function showStatusKey(key) {
    lastFeedback = { kind: 'error', key: key };
    renderFeedback();
  }

  function showCancelNoteKey(key) {
    lastFeedback = { kind: 'cancel', key: key };
    renderFeedback();
  }

  function pad2(value) {
    return value < 10 ? '0' + String(value) : String(value);
  }

  function formatLocalDateTime(input) {
    if (typeof input !== 'string' || !input.trim()) {
      return '';
    }
    var date = new Date(input);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return (
      date.getFullYear() +
      '-' +
      pad2(date.getMonth() + 1) +
      '-' +
      pad2(date.getDate()) +
      ' ' +
      pad2(date.getHours()) +
      ':' +
      pad2(date.getMinutes())
    );
  }

  function formatBytes(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
      return '';
    }
    if (bytes < 1024) {
      return Math.round(bytes) + ' B';
    }
    var units = ['KB', 'MB', 'GB'];
    var value = bytes / 1024;
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    if (unit === 0) {
      return (value >= 10 ? Math.round(value) : value.toFixed(1)) + ' KB';
    }
    return value.toFixed(1) + ' ' + units[unit];
  }

  function validateSiteName(showIfEmpty) {
    if (!siteNameInput || !siteNameError) {
      return true;
    }
    var m = msg();
    var raw = siteNameInput.value;
    var trimmed = raw.trim();
    var err = '';
    if (trimmed.length === 0) {
      err = m.siteNameEmptyErr;
    } else if (trimmed.endsWith('.') || raw.endsWith(' ')) {
      err = m.siteNameTrailingErr;
    }

    if (err && (showIfEmpty || nameTouched)) {
      siteNameError.hidden = false;
      siteNameError.textContent = err;
      siteNameInput.setAttribute('aria-invalid', 'true');
    } else {
      siteNameError.hidden = true;
      siteNameError.textContent = '';
      siteNameInput.setAttribute('aria-invalid', 'false');
    }
    return err === '';
  }

  function isTargetDirBlocking() {
    if (!dirInspection) {
      return false;
    }
    return dirInspection.state !== 'missing' && dirInspection.state !== 'empty';
  }

  function syncCreateEnabled() {
    var nameOk = validateSiteName(false);
    var dirBlocked = isTargetDirBlocking();
    if (createBtn) {
      createBtn.disabled = busy || !nameOk || dirBlocked;
    }
  }

  function formatSiteLocaleSummary() {
    var baseName = LOCALE_NATIVE_NAMES[selectedSourceLocale] || selectedSourceLocale;
    if (bilingualEnglish && selectedSourceLocale !== 'en') {
      return baseName + ' + ' + LOCALE_NATIVE_NAMES.en;
    }
    return baseName;
  }

  function syncFooterSummary() {
    if (!footerSummary) {
      return;
    }
    var m = msg();
    var info = m.templates[selectedTemplate] || { name: selectedTemplate };
    var parts = [m.footerSelectedPrefix + info.name, formatSiteLocaleSummary()];
    if (pickedDir && dirInspection) {
      if (dirInspection.state === 'missing' || dirInspection.state === 'empty') {
        parts.push(m.footerDirReady);
      } else if (dirInspection.state === 'existing-project') {
        parts.push(m.footerDirExisting);
      } else {
        parts.push(m.footerDirNonEmpty);
      }
    } else {
      parts.push(m.footerDirPending);
    }
    if (seedState.mode === 'files' && seedState.files.length > 0) {
      parts.push(m.footerSeedFiles(seedState.files.length));
    } else if (seedState.mode === 'dir' && seedState.dir) {
      parts.push(m.footerSeedDir);
    }
    footerSummary.textContent = parts.join(' · ');
  }

  function setBusy(nextBusy, actionLabel) {
    var m = msg();
    busy = nextBusy;
    busyAction = nextBusy ? actionLabel || '' : '';
    if (createBtn) {
      createBtn.textContent =
        nextBusy && busyAction === 'create' ? m.createBtnBusy : m.createBtnIdle;
    }
    if (openBtn) {
      openBtn.disabled = nextBusy;
    }
    if (restoreOpenBtn) {
      restoreOpenBtn.disabled = nextBusy;
    }
    if (restoreCloseBtn) {
      restoreCloseBtn.disabled = nextBusy;
    }
    if (restoreCancelBtn) {
      restoreCancelBtn.disabled = nextBusy;
    }
    if (restorePickArchiveBtn) {
      restorePickArchiveBtn.disabled = nextBusy;
    }
    if (restorePickDirBtn) {
      restorePickDirBtn.disabled = nextBusy;
    }
    if (pickDirBtn) {
      pickDirBtn.disabled = nextBusy;
    }
    if (clearDirBtn) {
      clearDirBtn.disabled = nextBusy;
    }
    if (openExistingDirBtn) {
      openExistingDirBtn.disabled = nextBusy;
    }
    if (pickSeedFilesBtn) {
      pickSeedFilesBtn.disabled = nextBusy;
    }
    if (pickSeedDirBtn) {
      pickSeedDirBtn.disabled = nextBusy;
    }
    if (clearSeedBtn) {
      clearSeedBtn.disabled = nextBusy;
    }
    if (siteNameInput) {
      siteNameInput.disabled = nextBusy;
    }
    if (siteAuthorInput) {
      siteAuthorInput.disabled = nextBusy;
    }
    if (siteSourceLocaleSelect) {
      siteSourceLocaleSelect.disabled = nextBusy;
    }
    if (templateSelect) {
      templateSelect.disabled = nextBusy;
    }
    if (previewApplyBtn) {
      previewApplyBtn.disabled = nextBusy || selectedTemplate === previewingTemplateId;
    }
    if (uiLangSelect) {
      uiLangSelect.disabled = nextBusy;
    }
    for (var u = 0; u < uiLangButtons.length; u += 1) {
      var uBtn = uiLangButtons[u];
      uBtn.disabled = nextBusy;
      uBtn.setAttribute(
        'tabindex',
        nextBusy ? '-1' : uBtn.getAttribute('aria-checked') === 'true' ? '0' : '-1',
      );
    }
    if (themeToggleBtn) {
      themeToggleBtn.disabled = nextBusy;
    }
    if (recentSearchInput) {
      recentSearchInput.disabled = nextBusy;
    }
    for (var p = 0; p < previewButtons.length; p += 1) {
      previewButtons[p].disabled = nextBusy;
    }
    for (var c = 0; c < templateCards.length; c += 1) {
      var tplCard = templateCards[c];
      tplCard.classList.toggle('is-disabled', nextBusy);
      tplCard.setAttribute('aria-disabled', nextBusy ? 'true' : 'false');
      if (nextBusy) {
        tplCard.setAttribute('tabindex', '-1');
      }
    }
    if (!nextBusy) {
      syncTemplateSelection(selectedTemplate);
    }
    if (restoreSubmitBtn) {
      restoreSubmitBtn.textContent =
        nextBusy && busyAction === 'restore' ? m.restoreSubmitBusy : m.restoreSubmitIdle;
    }
    var recentBtns = recentList ? recentList.querySelectorAll('button') : [];
    for (var i = 0; i < recentBtns.length; i += 1) {
      recentBtns[i].disabled = nextBusy;
    }
    syncSiteLocaleControls();
    syncCreateEnabled();
    syncRestoreSubmitState();
  }

  function syncTemplateSelection(templateId) {
    var m = msg();
    if (!m.templates[templateId]) {
      return;
    }
    selectedTemplate = templateId;
    if (templateSelect && templateSelect.value !== templateId) {
      templateSelect.value = templateId;
    }
    for (var i = 0; i < templateCards.length; i += 1) {
      var card = templateCards[i];
      var isMatch = card.getAttribute('data-template') === templateId;
      card.classList.toggle('is-selected', isMatch);
      card.setAttribute('aria-checked', isMatch ? 'true' : 'false');
      card.setAttribute('tabindex', isMatch ? '0' : '-1');
    }
    syncFooterSummary();
  }

  function updateSegIndicator(group, indicator, activeSelector, instant) {
    if (!group || !indicator) {
      return;
    }
    var activeBtn = group.querySelector(activeSelector);
    if (!activeBtn) {
      return;
    }
    var btnRect =
      typeof activeBtn.getBoundingClientRect === 'function'
        ? activeBtn.getBoundingClientRect()
        : null;
    var groupRect =
      typeof group.getBoundingClientRect === 'function' ? group.getBoundingClientRect() : null;
    var x;
    var w;
    if (btnRect && groupRect && btnRect.width > 0 && groupRect.width > 0) {
      x = Math.round((btnRect.left - groupRect.left - (group.clientLeft || 0)) * 100) / 100;
      w = Math.round(btnRect.width * 100) / 100;
    } else if (activeBtn.offsetWidth > 0) {
      x = activeBtn.offsetLeft;
      w = activeBtn.offsetWidth;
    } else {
      return;
    }
    var reduceMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var snapNow = Boolean(instant || reduceMotion || !group.classList.contains('is-ready'));
    if (snapNow) {
      indicator.style.transition = 'none';
    }
    group.style.setProperty('--seg-x', x + 'px');
    group.style.setProperty('--seg-w', w + 'px');
    if (snapNow) {
      group.classList.add('is-ready');
      void indicator.offsetWidth;
      indicator.style.transition = '';
    }
  }

  function updateLocaleSegIndicator(instant) {
    updateSegIndicator(
      localeSegGroup,
      localeSegIndicator,
      '[data-site-locale][aria-checked="true"]',
      instant,
    );
  }

  function updateUiLangSegIndicator(instant) {
    updateSegIndicator(
      uiLangSegGroup,
      uiLangSegIndicator,
      '[data-ui-locale][aria-checked="true"]',
      instant,
    );
  }

  function syncUiLangControls(instant) {
    for (var i = 0; i < uiLangButtons.length; i += 1) {
      var btn = uiLangButtons[i];
      var isMatch = btn.getAttribute('data-ui-locale') === activeLocale;
      btn.setAttribute('aria-checked', isMatch ? 'true' : 'false');
      btn.setAttribute('tabindex', busy ? '-1' : isMatch ? '0' : '-1');
      btn.disabled = busy;
    }
    updateUiLangSegIndicator(instant);
  }

  function syncSiteLocaleControls(instant) {
    var normalized = negotiateLocale(selectedSourceLocale) || DEFAULT_LOCALE;
    selectedSourceLocale = normalized;
    if (siteSourceLocaleSelect && siteSourceLocaleSelect.value !== normalized) {
      siteSourceLocaleSelect.value = normalized;
    }
    for (var i = 0; i < siteLocaleButtons.length; i += 1) {
      var btn = siteLocaleButtons[i];
      var isMatch = btn.getAttribute('data-site-locale') === normalized;
      btn.setAttribute('aria-checked', isMatch ? 'true' : 'false');
      btn.setAttribute('tabindex', busy ? '-1' : isMatch ? '0' : '-1');
      btn.disabled = busy;
    }
    if (siteBilingualBtn) {
      var allowBilingual = normalized !== 'en';
      siteBilingualBtn.disabled = busy || !allowBilingual;
      siteBilingualBtn.setAttribute(
        'aria-checked',
        allowBilingual && bilingualEnglish ? 'true' : 'false',
      );
    }
    updateLocaleSegIndicator(instant);
    syncFooterSummary();
  }

  function selectSiteSourceLocale(nextLocale) {
    siteLocaleTouched = true;
    selectedSourceLocale = negotiateLocale(nextLocale) || DEFAULT_LOCALE;
    if (selectedSourceLocale === 'en') {
      bilingualEnglish = false;
    }
    syncSiteLocaleControls();
  }

  function renderDirInspection() {
    if (!dirPathDisplay || !dirStatusEl || !dirStatusText || !clearDirBtn || !openExistingDirBtn) {
      return;
    }
    var m = msg();
    if (!pickedDir || !dirInspection) {
      dirPathDisplay.textContent = m.dirPlaceholder;
      dirPathDisplay.removeAttribute('title');
      dirPathDisplay.classList.add('is-placeholder');
      clearDirBtn.hidden = true;
      dirStatusEl.hidden = true;
      dirStatusEl.className = 'np-dir-status';
      openExistingDirBtn.hidden = true;
      syncCreateEnabled();
      syncFooterSummary();
      return;
    }

    dirPathDisplay.textContent = pickedDir;
    dirPathDisplay.title = pickedDir;
    dirPathDisplay.classList.remove('is-placeholder');
    clearDirBtn.hidden = false;
    dirStatusEl.hidden = false;
    openExistingDirBtn.hidden = true;

    if (dirInspection.state === 'missing') {
      dirStatusEl.className = 'np-dir-status is-ok';
      dirStatusText.textContent = m.dirMissingOk;
    } else if (dirInspection.state === 'empty') {
      dirStatusEl.className = 'np-dir-status is-ok';
      dirStatusText.textContent = m.dirEmptyOk;
    } else if (dirInspection.state === 'existing-project') {
      dirStatusEl.className = 'np-dir-status is-warn';
      dirStatusText.textContent = m.dirExistingWarn(dirInspection.siteName);
      openExistingDirBtn.hidden = false;
    } else if (dirInspection.state === 'not-directory') {
      dirStatusEl.className = 'np-dir-status is-danger';
      dirStatusText.textContent = m.dirNotDirDanger;
    } else {
      dirStatusEl.className = 'np-dir-status is-danger';
      dirStatusText.textContent = m.dirNonEmptyDanger(dirInspection.entryCount || 1);
    }
    syncCreateEnabled();
    syncFooterSummary();
  }

  function renderSeedSummary() {
    if (!seedSummaryBadge || !seedSelectedInfo || !clearSeedBtn) {
      return;
    }
    var m = msg();
    if (seedState.mode === 'files' && seedState.files.length > 0) {
      seedSummaryBadge.textContent = m.seedFilesBadge(seedState.files.length);
      seedSelectedInfo.hidden = false;
      var previewNames = seedState.files
        .slice(0, 3)
        .map(function (item) {
          return item.name;
        })
        .join(m.listSep);
      seedSelectedInfo.textContent = m.seedFilesSelected(previewNames, seedState.files.length);
      clearSeedBtn.hidden = false;
    } else if (seedState.mode === 'dir' && seedState.dir) {
      var count = seedState.photoCount || 0;
      seedSummaryBadge.textContent = m.seedDirBadge(count);
      seedSelectedInfo.hidden = false;
      seedSelectedInfo.textContent = m.seedDirSelected(seedState.dir, count);
      clearSeedBtn.hidden = false;
    } else {
      seedSummaryBadge.textContent = m.seedNoneBadge;
      seedSelectedInfo.hidden = true;
      seedSelectedInfo.textContent = '';
      clearSeedBtn.hidden = true;
    }
    syncFooterSummary();
  }

  function populateTemplatePreview(templateId) {
    var m = msg();
    var info = m.templates[templateId];
    if (!info || !previewDialog) {
      return;
    }
    previewingTemplateId = templateId;
    if (previewTitle) {
      previewTitle.textContent = info.name;
    }
    if (previewDesc) {
      previewDesc.textContent = info.desc;
    }
    if (previewPages) {
      previewPages.innerHTML = '';
      for (var i = 0; i < info.pages.length; i += 1) {
        var li = document.createElement('li');
        li.textContent = info.pages[i];
        previewPages.appendChild(li);
      }
    }
    if (previewLook) {
      previewLook.textContent = info.look;
    }
    if (previewApplyBtn) {
      previewApplyBtn.disabled = busy || selectedTemplate === templateId;
      previewApplyBtn.textContent =
        selectedTemplate === templateId ? m.previewApplied : m.previewApply;
    }
  }

  function restoreDialogFocus(trigger) {
    if (trigger && typeof trigger.focus === 'function' && document.contains(trigger)) {
      trigger.focus();
    }
  }

  function isPointerOutsideDialog(dialogEl, event) {
    var rect = dialogEl.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  function bindDialogBackdropClose(dialogEl, closeFn) {
    if (!dialogEl) {
      return;
    }
    var pointerDownOnBackdrop = false;
    var resetTimer = null;
    function clearResetTimer() {
      if (resetTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(resetTimer);
      }
      resetTimer = null;
    }
    function resetPointerDown() {
      clearResetTimer();
      pointerDownOnBackdrop = false;
    }
    function markPointerDown(event) {
      if (event.isPrimary === false) {
        return;
      }
      clearResetTimer();
      if (typeof event.button === 'number' && event.button !== 0) {
        pointerDownOnBackdrop = false;
        return;
      }
      pointerDownOnBackdrop = event.target === dialogEl && isPointerOutsideDialog(dialogEl, event);
    }
    function scheduleResetAfterMouseUp() {
      if (!pointerDownOnBackdrop) {
        return;
      }
      clearResetTimer();
      if (typeof setTimeout === 'function') {
        resetTimer = setTimeout(function () {
          resetTimer = null;
          pointerDownOnBackdrop = false;
        }, 0);
      }
    }
    dialogEl.addEventListener('pointerdown', markPointerDown);
    dialogEl.addEventListener('mousedown', markPointerDown);
    dialogEl.addEventListener('pointercancel', resetPointerDown);
    dialogEl.addEventListener('cancel', resetPointerDown);
    dialogEl.addEventListener('close', resetPointerDown);
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('blur', resetPointerDown);
      window.addEventListener('mouseup', scheduleResetAfterMouseUp);
      cleanupCallbacks.push(function () {
        clearResetTimer();
        if (typeof window.removeEventListener === 'function') {
          window.removeEventListener('blur', resetPointerDown);
          window.removeEventListener('mouseup', scheduleResetAfterMouseUp);
        }
      });
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', resetPointerDown);
      cleanupCallbacks.push(function () {
        if (typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', resetPointerDown);
        }
      });
    }
    dialogEl.addEventListener('click', function (event) {
      var startedOnBackdrop = pointerDownOnBackdrop;
      resetPointerDown();
      if (!startedOnBackdrop || event.target !== dialogEl || event.detail === 0) {
        return;
      }
      if (isPointerOutsideDialog(dialogEl, event)) {
        closeFn();
      }
    });
  }

  function openTemplatePreview(templateId) {
    if (!previewDialog || !msg().templates[templateId]) {
      return;
    }
    var alreadyOpen = Boolean(previewDialog.open);
    if (!alreadyOpen) {
      lastPreviewTrigger = document.activeElement;
    }
    populateTemplatePreview(templateId);
    if (alreadyOpen) {
      return;
    }
    if (typeof previewDialog.showModal === 'function') {
      previewDialog.showModal();
    } else {
      previewDialog.setAttribute('open', 'open');
    }
  }

  function closeTemplatePreview() {
    if (!previewDialog) {
      return;
    }
    if (typeof previewDialog.close === 'function' && previewDialog.open) {
      previewDialog.close();
    } else {
      previewDialog.removeAttribute('open');
      restoreDialogFocus(lastPreviewTrigger);
      lastPreviewTrigger = null;
    }
  }

  function syncRestoreSubmitState() {
    if (!restoreSubmitBtn) {
      return;
    }
    var hasArchive = Boolean(restoreState.archivePath);
    var dirBlocked =
      restoreState.dirInspection &&
      restoreState.dirInspection.state !== 'missing' &&
      restoreState.dirInspection.state !== 'empty';
    restoreSubmitBtn.disabled = busy || !hasArchive || Boolean(dirBlocked);
  }

  function renderRestoreDialogState() {
    var m = msg();
    if (restoreArchiveLabel) {
      if (restoreState.archivePath) {
        var metaParts = [];
        var sizeText = formatBytes(restoreState.archiveBytes);
        if (sizeText) {
          metaParts.push(sizeText);
        }
        var mtimeText = formatLocalDateTime(restoreState.archiveMtime);
        if (mtimeText) {
          metaParts.push(mtimeText);
        }
        restoreArchiveLabel.textContent =
          metaParts.length > 0
            ? restoreState.archiveName + ' · ' + metaParts.join(' · ')
            : restoreState.archiveName;
        restoreArchiveLabel.classList.remove('is-placeholder');
      } else {
        restoreArchiveLabel.textContent = m.restoreArchivePlaceholder;
        restoreArchiveLabel.classList.add('is-placeholder');
      }
    }
    if (restoreDirLabel) {
      if (restoreState.targetRoot) {
        restoreDirLabel.textContent = restoreState.targetRoot;
        restoreDirLabel.classList.remove('is-placeholder');
      } else {
        restoreDirLabel.textContent = m.restoreDirPlaceholder;
        restoreDirLabel.classList.add('is-placeholder');
      }
    }
    if (restoreDirStatus) {
      var ins = restoreState.dirInspection;
      if (!restoreState.targetRoot || !ins) {
        restoreDirStatus.hidden = true;
        restoreDirStatus.textContent = '';
        restoreDirStatus.className = 'np-dir-status';
      } else {
        restoreDirStatus.hidden = false;
        if (ins.state === 'missing' || ins.state === 'empty') {
          restoreDirStatus.className = 'np-dir-status is-ok';
          restoreDirStatus.textContent =
            ins.state === 'missing' ? m.restoreDirMissingOk : m.restoreDirEmptyOk;
        } else if (ins.state === 'existing-project') {
          restoreDirStatus.className = 'np-dir-status is-warn';
          restoreDirStatus.textContent = m.restoreDirExistingWarn;
        } else {
          restoreDirStatus.className = 'np-dir-status is-danger';
          restoreDirStatus.textContent = m.restoreDirNonEmptyDanger;
        }
      }
    }
    syncRestoreSubmitState();
  }

  function openRestoreDialog() {
    if (!restoreDialog) {
      return;
    }
    var alreadyOpen = Boolean(restoreDialog.open);
    if (!alreadyOpen) {
      lastRestoreTrigger = document.activeElement;
    }
    if (restoreErrorEl) {
      restoreErrorEl.hidden = true;
      restoreErrorEl.textContent = '';
    }
    renderRestoreDialogState();
    if (alreadyOpen) {
      return;
    }
    if (typeof restoreDialog.showModal === 'function') {
      restoreDialog.showModal();
    } else {
      restoreDialog.setAttribute('open', 'open');
    }
  }

  function closeRestoreDialog() {
    if (!restoreDialog || busy) {
      return;
    }
    if (typeof restoreDialog.close === 'function' && restoreDialog.open) {
      restoreDialog.close();
    } else {
      restoreDialog.removeAttribute('open');
      restoreDialogFocus(lastRestoreTrigger);
      lastRestoreTrigger = null;
    }
  }

  function shortDirLabel(absRoot) {
    if (typeof absRoot !== 'string') {
      return '';
    }
    var parts = absRoot.split(/[\\/]+/u).filter(Boolean);
    if (parts.length <= 2) {
      return absRoot;
    }
    return parts.slice(-2).join(' / ');
  }

  function makeRecentIconSvg(kind, pinned) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 256 256');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var path = document.createElementNS(ns, 'path');
    if (kind === 'pin') {
      path.setAttribute('d', pinned ? PH_PIN_FILL_PATH : PH_PIN_REGULAR_PATH);
    } else {
      path.setAttribute('d', PH_X_PATH);
    }
    svg.appendChild(path);
    return svg;
  }

  function renderRecentList(entries) {
    if (!recentList || !recentEmpty) {
      return;
    }
    var m = msg();
    recentList.innerHTML = '';
    if (!Array.isArray(entries) || entries.length === 0) {
      recentEmpty.textContent = m.recentEmpty;
      recentEmpty.hidden = false;
      return;
    }
    var q = recentSearchQuery.trim().toLowerCase();
    var filtered = q
      ? entries.filter(function (item) {
          var hay = ((item.name || '') + ' ' + (item.root || '')).toLowerCase();
          return hay.indexOf(q) >= 0;
        })
      : entries;
    if (filtered.length === 0) {
      recentEmpty.textContent = m.recentNoMatch;
      recentEmpty.hidden = false;
      return;
    }
    recentEmpty.hidden = true;
    var shown = filtered.slice(0, 20);
    for (var i = 0; i < shown.length; i += 1) {
      var entry = shown[i];
      var isPinned = entry.pinned === true;
      var li = document.createElement('li');
      li.className = 'np-recent-item' + (isPinned ? ' is-pinned' : '');
      li.setAttribute('data-recent-item', entry.root);
      if (isPinned) {
        li.setAttribute('data-pinned', 'true');
      }

      var itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'np-recent-btn';
      itemBtn.setAttribute('data-recent-root', entry.root);
      itemBtn.title = entry.root;
      itemBtn.disabled = busy;

      var titleSpan = document.createElement('span');
      titleSpan.className = 'np-recent-name';
      titleSpan.textContent = entry.name || entry.root;

      var subSpan = document.createElement('span');
      subSpan.className = 'np-recent-sub';
      var tplInfo = entry.templateId ? m.templates[entry.templateId] : null;
      var familyName =
        !tplInfo && entry.templateId && m.styleFamilies ? m.styleFamilies[entry.templateId] : null;
      var tplName = tplInfo ? tplInfo.name + ' · ' : familyName ? familyName + ' · ' : '';
      subSpan.textContent = tplName + shortDirLabel(entry.root);

      itemBtn.appendChild(titleSpan);
      itemBtn.appendChild(subSpan);
      var openedAtText = formatLocalDateTime(entry.openedAt);
      if (openedAtText) {
        var timeSpan = document.createElement('span');
        timeSpan.className = 'np-recent-time';
        timeSpan.textContent = openedAtText;
        itemBtn.appendChild(timeSpan);
      }

      var actions = document.createElement('div');
      actions.className = 'np-recent-actions';

      var pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = 'np-recent-icon-btn' + (isPinned ? ' is-pinned' : '');
      pinBtn.setAttribute('data-recent-pin', entry.root);
      pinBtn.setAttribute('aria-label', isPinned ? m.recentUnpin : m.recentPin);
      pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      pinBtn.title = isPinned ? m.recentUnpin : m.recentPin;
      pinBtn.disabled = busy;
      pinBtn.appendChild(makeRecentIconSvg('pin', isPinned));

      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'np-recent-icon-btn is-danger';
      removeBtn.setAttribute('data-recent-remove', entry.root);
      removeBtn.setAttribute('aria-label', m.recentRemove);
      removeBtn.title = m.recentRemove;
      removeBtn.disabled = busy;
      removeBtn.appendChild(makeRecentIconSvg('remove'));

      (function (targetRoot) {
        itemBtn.addEventListener('click', function () {
          void openRecent(targetRoot);
        });
        pinBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          void togglePinRecentItem(targetRoot);
        });
        removeBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          void removeRecentItem(targetRoot);
        });
      })(entry.root);

      actions.appendChild(pinBtn);
      actions.appendChild(removeBtn);
      li.appendChild(itemBtn);
      li.appendChild(actions);
      recentList.appendChild(li);
    }
  }

  function findRecentButtonByAttr(attrName, rootValue) {
    if (!recentList) {
      return null;
    }
    var buttons = recentList.querySelectorAll('button[' + attrName + ']');
    for (var i = 0; i < buttons.length; i += 1) {
      if (buttons[i].getAttribute(attrName) === rootValue) {
        return buttons[i];
      }
    }
    return null;
  }

  async function togglePinRecentItem(root) {
    var b = bridge();
    if (busy || !b || typeof b.togglePinRecentProject !== 'function') {
      return;
    }
    var seq = (recentRequestSeq += 1);
    try {
      var entries = await b.togglePinRecentProject(root);
      if (seq !== recentRequestSeq) {
        return;
      }
      var hadPinFocus =
        document.activeElement &&
        typeof document.activeElement.getAttribute === 'function' &&
        document.activeElement.getAttribute('data-recent-pin') === root;
      cachedRecentEntries = Array.isArray(entries) ? entries : cachedRecentEntries;
      renderRecentList(cachedRecentEntries);
      if (hadPinFocus) {
        var restoredBtn = findRecentButtonByAttr('data-recent-pin', root);
        if (restoredBtn) {
          restoredBtn.focus();
        }
      }
    } catch {
      // ignore error
    }
  }

  async function removeRecentItem(root) {
    var b = bridge();
    if (busy || !b || typeof b.removeRecentProject !== 'function') {
      return;
    }
    var seq = (recentRequestSeq += 1);
    try {
      var entries = await b.removeRecentProject(root);
      if (seq !== recentRequestSeq) {
        return;
      }
      var hadRemoveFocus =
        document.activeElement &&
        typeof document.activeElement.getAttribute === 'function' &&
        document.activeElement.getAttribute('data-recent-remove') === root;
      var removedIndex = -1;
      if (hadRemoveFocus && recentList) {
        var items = recentList.querySelectorAll('.np-recent-item');
        for (var i = 0; i < items.length; i += 1) {
          if (items[i].getAttribute('data-recent-item') === root) {
            removedIndex = i;
            break;
          }
        }
      }
      cachedRecentEntries = Array.isArray(entries) ? entries : cachedRecentEntries;
      renderRecentList(cachedRecentEntries);
      if (hadRemoveFocus) {
        var remainingBtns = recentList ? recentList.querySelectorAll('[data-recent-root]') : [];
        if (remainingBtns.length > 0) {
          var nextIndex = removedIndex >= 0 ? Math.min(removedIndex, remainingBtns.length - 1) : 0;
          remainingBtns[nextIndex].focus();
        } else if (recentSearchInput) {
          recentSearchInput.focus();
        }
      }
    } catch {
      // ignore error
    }
  }

  async function refreshRecent() {
    if (!recentList || !recentEmpty) {
      return;
    }
    var b = bridge();
    if (!b || typeof b.getRecentProjects !== 'function') {
      return;
    }
    var seq = (recentRequestSeq += 1);
    try {
      var entries = await b.getRecentProjects();
      if (seq !== recentRequestSeq) {
        return;
      }
      cachedRecentEntries = Array.isArray(entries) ? entries : [];
      renderRecentList(cachedRecentEntries);
    } catch {
      if (seq !== recentRequestSeq) {
        return;
      }
      cachedRecentEntries = [];
      renderRecentList([]);
    }
  }

  async function openRecent(root) {
    if (busy) {
      return;
    }
    var m = msg();
    var b = bridge();
    if (!b || typeof b.switchProject !== 'function') {
      showStatusKey('bridgeNotReady');
      return;
    }
    showStatus('');
    setBusy(true, 'open');
    try {
      var res = await b.switchProject(root);
      if (res && !res.ok) {
        showStatus(res.message || m.openFailedFallback);
        void refreshRecent();
      }
    } catch (error) {
      showStatus(error && error.message ? error.message : String(error));
    } finally {
      setBusy(false, '');
    }
  }

  function applyUiLanguage(nextLocale, options) {
    var resolved = negotiateLocale(nextLocale) || DEFAULT_LOCALE;
    activeLocale = resolved;
    document.documentElement.lang = resolved;

    var m = msg();
    document.title = m.windowTitle;
    setText(titlebarText, m.titlebarText);

    if (uiLangSelect) {
      if (uiLangSelect.value !== resolved) {
        uiLangSelect.value = resolved;
      }
      uiLangSelect.setAttribute('aria-label', m.uiLangLabel);
      uiLangSelect.title = m.uiLangLabel;
    }
    var snapIndicators = Boolean(options && options.instant);
    if (uiLangSegGroup) {
      uiLangSegGroup.setAttribute('aria-label', m.uiLangLabel);
    }
    syncUiLangControls(snapIndicators);

    var isLight = document.documentElement.getAttribute('data-theme') === 'light';
    syncThemeToggleButton(isLight ? 'light' : 'dark', m);

    if (launcherAside) {
      launcherAside.setAttribute('aria-label', m.asideAriaLabel);
    }
    setText(recentHeading, m.recentHeading);
    setText(recentEmpty, m.recentEmpty);
    if (recentSearchInput) {
      recentSearchInput.placeholder = m.recentSearchPlaceholder;
      recentSearchInput.setAttribute('aria-label', m.recentSearchAria);
    }
    setText(openLabel, m.openSiteDir);
    setText(restoreLabel, m.restoreFromBackup);
    setText(launcherLicenseNote, m.licenseNote);

    setText(step1Badge, m.step1Badge);
    setText(step1Heading, m.step1Heading);
    setText(step1Hint, m.step1Hint);

    if (templateSelect) {
      templateSelect.setAttribute('aria-label', m.starterSelectAria);
      var selectOpts = templateSelect.options;
      for (var i = 0; i < selectOpts.length; i += 1) {
        var opt = selectOpts[i];
        var tpl = m.templates[opt.value];
        if (tpl) {
          opt.textContent =
            opt.value === 'swiss-editorial-portfolio' ? tpl.name + m.recommendedSuffix : tpl.name;
        }
      }
    }

    for (var c = 0; c < templateCards.length; c += 1) {
      var card = templateCards[c];
      var tid = card.getAttribute('data-template');
      var tplMeta = tid ? m.templates[tid] : null;
      if (!tplMeta) {
        continue;
      }
      setText(card.querySelector('.np-tpl-name'), tplMeta.name);
      setText(card.querySelector('.np-tpl-badge'), m.recommendedBadge);
      setText(card.querySelector('.np-tpl-desc'), tplMeta.cardDesc);
      var previewLinkEl = card.querySelector('.np-tpl-preview-link');
      setText(card.querySelector('.np-tpl-preview-label') || previewLinkEl, m.previewLink);
      if (previewLinkEl) {
        previewLinkEl.setAttribute('aria-label', tplMeta.name + ' · ' + m.previewLink);
      }
    }

    setText(step2Badge, m.step2Badge);
    setText(step2Heading, m.step2Heading);
    setText(step2Hint, m.step2Hint);
    setText(siteNameLabel, m.siteNameLabel);
    setText(siteNameReq, m.requiredTag);
    if (siteNameInput) {
      siteNameInput.placeholder = m.siteNamePlaceholder;
    }
    setText(siteAuthorLabel, m.siteAuthorLabel);
    if (siteAuthorInput) {
      siteAuthorInput.placeholder = m.siteAuthorPlaceholder;
    }
    setText(localeLabel, m.siteLocaleLabel);
    if (siteBilingualBtn) {
      if (siteBilingualLabel) {
        siteBilingualLabel.textContent = m.bilingualLabel;
      } else {
        siteBilingualBtn.textContent = m.bilingualLabel;
      }
      siteBilingualBtn.title = m.bilingualTitle;
    }
    if (!siteLocaleTouched) {
      selectedSourceLocale = resolved;
    }
    syncSiteLocaleControls(snapIndicators);

    setText(dirLabel, m.dirLabel);
    setText(clearDirBtn, m.clearDir);
    setText(pickDirBtn, m.pickDir);
    setText(openExistingDirBtn, m.openExistingDir);

    setText(seedSummaryLabel, m.seedSummaryLabel);
    setText(pickSeedFilesBtn, m.pickSeedFiles);
    setText(pickSeedDirBtn, m.pickSeedDir);
    setText(clearSeedBtn, m.clearSeed);
    setText(seedNoteEl, m.seedNote);

    if (createBtn) {
      createBtn.textContent = busy && busyAction === 'create' ? m.createBtnBusy : m.createBtnIdle;
    }

    if (previewCloseBtn) {
      previewCloseBtn.setAttribute('aria-label', m.closePreviewAria);
      previewCloseBtn.title = m.close;
    }
    setText(previewPagesLabel, m.previewPagesLabel);
    setText(previewLookLabel, m.previewLookLabel);
    if (previewDialog && previewDialog.open) {
      populateTemplatePreview(previewingTemplateId);
    }

    setText(restoreDialogTitle, m.restoreDialogTitle);
    setText(restoreDialogSub, m.restoreDialogSub);
    if (restoreCloseBtn) {
      restoreCloseBtn.setAttribute('aria-label', m.closeRestoreAria);
      restoreCloseBtn.title = m.close;
    }
    setText(restoreStep1Label, m.restoreStep1Label);
    setText(restorePickArchiveBtn, m.restorePickArchive);
    setText(restoreStep2Label, m.restoreStep2Label);
    setText(restorePickDirBtn, m.pickDir);
    setText(restoreCancelBtn, m.cancel);
    if (restoreSubmitBtn) {
      restoreSubmitBtn.textContent =
        busy && busyAction === 'restore' ? m.restoreSubmitBusy : m.restoreSubmitIdle;
    }

    renderRecentList(cachedRecentEntries);
    renderDirInspection();
    renderSeedSummary();
    renderRestoreDialogState();
    renderFeedback();
    syncCreateEnabled();
    syncFooterSummary();
    updateLocaleSegIndicator(snapIndicators);

    if (options && options.notifyDesktop) {
      var b = bridge();
      if (b && typeof b.setUiLanguage === 'function') {
        try {
          void Promise.resolve(b.setUiLanguage(resolved)).catch(function () {});
        } catch {
          // ignore bridge error
        }
      }
    }
  }

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', function () {
      if (busy) {
        return;
      }
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'light' ? 'dark' : 'light');
    });
  }

  if (uiLangSelect) {
    uiLangSelect.addEventListener('change', function () {
      if (busy) {
        return;
      }
      applyUiLanguage(uiLangSelect.value, { notifyDesktop: true });
    });
  }

  for (var u = 0; u < uiLangButtons.length; u += 1) {
    (function (btn) {
      btn.addEventListener('click', function () {
        if (busy) {
          return;
        }
        var targetLocale = btn.getAttribute('data-ui-locale');
        if (targetLocale) {
          applyUiLanguage(targetLocale, { notifyDesktop: true });
        }
      });
      btn.addEventListener('keydown', function (event) {
        if (busy) {
          return;
        }
        var idx = uiLangButtons.indexOf(btn);
        if (idx < 0) {
          return;
        }
        var nextIdx = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          nextIdx = (idx + 1) % uiLangButtons.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          nextIdx = (idx - 1 + uiLangButtons.length) % uiLangButtons.length;
        } else if (event.key === 'Home') {
          nextIdx = 0;
        } else if (event.key === 'End') {
          nextIdx = uiLangButtons.length - 1;
        }
        if (nextIdx >= 0) {
          event.preventDefault();
          var nextBtn = uiLangButtons[nextIdx];
          var nextLocale = nextBtn.getAttribute('data-ui-locale');
          if (nextLocale) {
            applyUiLanguage(nextLocale, { notifyDesktop: true });
          }
          nextBtn.focus();
        }
      });
    })(uiLangButtons[u]);
  }

  for (var i = 0; i < templateCards.length; i += 1) {
    (function (card) {
      card.addEventListener('click', function (event) {
        if (busy) {
          return;
        }
        var target = event.target;
        if (target && target.closest && target.closest('[data-preview-template]')) {
          return;
        }
        syncTemplateSelection(card.getAttribute('data-template'));
      });
      card.addEventListener('keydown', function (event) {
        if (busy) {
          return;
        }
        var target = event.target;
        if (target && target.closest && target.closest('[data-preview-template]')) {
          return;
        }
        var idx = templateCards.indexOf(card);
        if (idx < 0) {
          return;
        }
        var nextIdx = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          nextIdx = (idx + 1) % templateCards.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          nextIdx = (idx - 1 + templateCards.length) % templateCards.length;
        } else if (event.key === 'Home') {
          nextIdx = 0;
        } else if (event.key === 'End') {
          nextIdx = templateCards.length - 1;
        } else if (event.key === ' ' || event.key === 'Enter') {
          event.preventDefault();
          syncTemplateSelection(card.getAttribute('data-template'));
          return;
        }
        if (nextIdx >= 0) {
          event.preventDefault();
          var targetCard = templateCards[nextIdx];
          syncTemplateSelection(targetCard.getAttribute('data-template'));
          targetCard.focus();
        }
      });
    })(templateCards[i]);
  }

  for (var j = 0; j < previewButtons.length; j += 1) {
    (function (btn) {
      btn.addEventListener('click', function (event) {
        event.stopPropagation();
        if (busy) {
          return;
        }
        var tid = btn.getAttribute('data-preview-template');
        if (tid) {
          openTemplatePreview(tid);
        }
      });
    })(previewButtons[j]);
  }

  if (previewCloseBtn) {
    previewCloseBtn.addEventListener('click', closeTemplatePreview);
  }
  if (previewDialog) {
    bindDialogBackdropClose(previewDialog, closeTemplatePreview);
    previewDialog.addEventListener('close', function () {
      var trigger = lastPreviewTrigger;
      lastPreviewTrigger = null;
      restoreDialogFocus(trigger);
    });
  }
  if (previewApplyBtn) {
    previewApplyBtn.addEventListener('click', function () {
      if (busy) {
        return;
      }
      syncTemplateSelection(previewingTemplateId);
      closeTemplatePreview();
    });
  }

  if (templateSelect) {
    templateSelect.addEventListener('change', function () {
      syncTemplateSelection(templateSelect.value);
    });
  }

  if (siteNameInput) {
    siteNameInput.addEventListener('input', function () {
      nameTouched = true;
      syncCreateEnabled();
    });
    siteNameInput.addEventListener('blur', function () {
      nameTouched = true;
      validateSiteName(true);
      syncCreateEnabled();
    });
  }

  if (siteSourceLocaleSelect) {
    siteSourceLocaleSelect.addEventListener('change', function () {
      if (busy) {
        return;
      }
      selectSiteSourceLocale(siteSourceLocaleSelect.value);
    });
  }

  for (var k = 0; k < siteLocaleButtons.length; k += 1) {
    (function (btn) {
      btn.addEventListener('click', function () {
        if (busy) {
          return;
        }
        selectSiteSourceLocale(btn.getAttribute('data-site-locale'));
      });
      btn.addEventListener('keydown', function (event) {
        if (busy) {
          return;
        }
        var idx = siteLocaleButtons.indexOf(btn);
        if (idx < 0) {
          return;
        }
        var nextIdx = -1;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          nextIdx = (idx + 1) % siteLocaleButtons.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          nextIdx = (idx - 1 + siteLocaleButtons.length) % siteLocaleButtons.length;
        } else if (event.key === 'Home') {
          nextIdx = 0;
        } else if (event.key === 'End') {
          nextIdx = siteLocaleButtons.length - 1;
        }
        if (nextIdx >= 0) {
          event.preventDefault();
          var targetBtn = siteLocaleButtons[nextIdx];
          selectSiteSourceLocale(targetBtn.getAttribute('data-site-locale'));
          targetBtn.focus();
        }
      });
    })(siteLocaleButtons[k]);
  }

  if (siteBilingualBtn) {
    siteBilingualBtn.addEventListener('click', function () {
      if (busy || selectedSourceLocale === 'en') {
        return;
      }
      siteLocaleTouched = true;
      bilingualEnglish = !bilingualEnglish;
      syncSiteLocaleControls();
    });
  }

  if (pickDirBtn) {
    pickDirBtn.addEventListener('click', async function () {
      if (busy || pickingDialog) {
        return;
      }
      var b = bridge();
      if (!b || typeof b.pickNewSiteDirectory !== 'function') {
        showStatusKey('bridgeNotReady');
        return;
      }
      showStatus('');
      pickingDialog = true;
      try {
        var res = await b.pickNewSiteDirectory();
        if (res && !res.canceled) {
          pickedDir = res.path;
          dirInspection = res.inspection;
          renderDirInspection();
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        pickingDialog = false;
      }
    });
  }

  if (clearDirBtn) {
    clearDirBtn.addEventListener('click', function () {
      if (busy) {
        return;
      }
      pickedDir = null;
      dirInspection = null;
      renderDirInspection();
    });
  }

  if (openExistingDirBtn) {
    openExistingDirBtn.addEventListener('click', async function () {
      if (busy || !pickedDir) {
        return;
      }
      var m = msg();
      var b = bridge();
      if (!b || typeof b.openSiteFromLauncher !== 'function') {
        return;
      }
      showStatus('');
      setBusy(true, 'open');
      try {
        var res = await b.openSiteFromLauncher(pickedDir);
        if (res && !res.ok && !res.canceled) {
          showStatus(res.message || m.openFailedFallback);
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        setBusy(false, '');
      }
    });
  }

  if (pickSeedFilesBtn) {
    pickSeedFilesBtn.addEventListener('click', async function () {
      if (busy || pickingDialog) {
        return;
      }
      var b = bridge();
      if (!b || typeof b.pickSeedFiles !== 'function') {
        return;
      }
      pickingDialog = true;
      try {
        var res = await b.pickSeedFiles();
        if (res && !res.canceled && Array.isArray(res.files) && res.files.length > 0) {
          seedState = { mode: 'files', dir: null, files: res.files, photoCount: res.files.length };
          renderSeedSummary();
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        pickingDialog = false;
      }
    });
  }

  if (pickSeedDirBtn) {
    pickSeedDirBtn.addEventListener('click', async function () {
      if (busy || pickingDialog) {
        return;
      }
      var b = bridge();
      if (!b || typeof b.pickSeedDirectory !== 'function') {
        return;
      }
      pickingDialog = true;
      try {
        var res = await b.pickSeedDirectory();
        if (res && !res.canceled && res.path) {
          seedState = { mode: 'dir', dir: res.path, files: [], photoCount: res.photoCount || 0 };
          renderSeedSummary();
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        pickingDialog = false;
      }
    });
  }

  if (clearSeedBtn) {
    clearSeedBtn.addEventListener('click', function () {
      if (busy) {
        return;
      }
      seedState = { mode: 'none', dir: null, files: [], photoCount: 0 };
      renderSeedSummary();
    });
  }

  if (createForm) {
    createForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (busy) {
        return;
      }
      nameTouched = true;
      if (!validateSiteName(true)) {
        if (siteNameInput) {
          siteNameInput.focus();
        }
        syncCreateEnabled();
        return;
      }
      if (isTargetDirBlocking()) {
        return;
      }
      var m = msg();
      var b = bridge();
      if (!b || typeof b.createProject !== 'function') {
        showStatusKey('bridgeNotReady');
        return;
      }

      showStatus('');
      setBusy(true, 'create');
      try {
        var templateId =
          (templateSelect && templateSelect.value) ||
          selectedTemplate ||
          'swiss-editorial-portfolio';
        var sourceLocale = negotiateLocale(selectedSourceLocale) || DEFAULT_LOCALE;
        var locales =
          bilingualEnglish && sourceLocale !== 'en' ? [sourceLocale, 'en'] : [sourceLocale];
        var payload = {
          siteTemplate: templateId,
          name: siteNameInput ? siteNameInput.value.trim() : '',
          author: siteAuthorInput ? siteAuthorInput.value.trim() : '',
          sourceLocale: sourceLocale,
          locales: locales,
        };
        if (pickedDir) {
          payload.root = pickedDir;
        }
        if (seedState.mode === 'dir' && seedState.dir) {
          payload.seedDirectory = seedState.dir;
        } else if (seedState.mode === 'files' && seedState.files.length > 0) {
          payload.seedFiles = seedState.files.map(function (item) {
            return item.path;
          });
        }

        var res = await b.createProject(payload);
        if (res && !res.ok) {
          if (res.canceled) {
            showCancelNoteKey('canceledNote');
          } else {
            showStatus(res.message || m.createFailedFallback);
          }
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        setBusy(false, '');
      }
    });
  }

  if (openBtn) {
    openBtn.addEventListener('click', async function () {
      if (busy) {
        return;
      }
      var m = msg();
      var b = bridge();
      if (!b || typeof b.openSiteFromLauncher !== 'function') {
        showStatusKey('bridgeNotReady');
        return;
      }
      showStatus('');
      setBusy(true, 'open');
      try {
        var res = await b.openSiteFromLauncher();
        if (res && !res.ok) {
          if (res.canceled) {
            showCancelNoteKey('canceledNote');
          } else {
            showStatus(res.message || m.openFailedFallback);
          }
        }
      } catch (error) {
        showStatus(error && error.message ? error.message : String(error));
      } finally {
        setBusy(false, '');
      }
    });
  }

  if (restoreOpenBtn) {
    restoreOpenBtn.addEventListener('click', openRestoreDialog);
  }
  if (restoreCloseBtn) {
    restoreCloseBtn.addEventListener('click', closeRestoreDialog);
  }
  if (restoreCancelBtn) {
    restoreCancelBtn.addEventListener('click', closeRestoreDialog);
  }
  if (restoreDialog) {
    bindDialogBackdropClose(restoreDialog, closeRestoreDialog);
    restoreDialog.addEventListener('cancel', function (e) {
      if (busy) {
        e.preventDefault();
      }
    });
    restoreDialog.addEventListener('close', function () {
      var trigger = lastRestoreTrigger;
      lastRestoreTrigger = null;
      restoreDialogFocus(trigger);
    });
  }

  if (restorePickArchiveBtn) {
    restorePickArchiveBtn.addEventListener('click', async function () {
      if (busy || pickingDialog) {
        return;
      }
      var b = bridge();
      if (!b || typeof b.pickBackupArchive !== 'function') {
        return;
      }
      pickingDialog = true;
      try {
        var res = await b.pickBackupArchive();
        if (res && !res.canceled) {
          restoreState.archivePath = res.path;
          restoreState.archiveName = res.name;
          restoreState.archiveBytes = res.bytes;
          restoreState.archiveMtime = res.mtime || null;
          if (restoreErrorEl) {
            restoreErrorEl.hidden = true;
            restoreErrorEl.textContent = '';
          }
          renderRestoreDialogState();
        }
      } catch (error) {
        var pickArchiveErr = error && error.message ? error.message : String(error);
        if (restoreErrorEl) {
          restoreErrorEl.hidden = false;
          restoreErrorEl.textContent = pickArchiveErr;
        }
      } finally {
        pickingDialog = false;
      }
    });
  }

  if (restorePickDirBtn) {
    restorePickDirBtn.addEventListener('click', async function () {
      if (busy || pickingDialog) {
        return;
      }
      var b = bridge();
      if (!b || typeof b.pickNewSiteDirectory !== 'function') {
        return;
      }
      pickingDialog = true;
      try {
        var res = await b.pickNewSiteDirectory();
        if (res && !res.canceled) {
          restoreState.targetRoot = res.path;
          restoreState.dirInspection = res.inspection;
          if (restoreErrorEl) {
            restoreErrorEl.hidden = true;
            restoreErrorEl.textContent = '';
          }
          renderRestoreDialogState();
        }
      } catch (error) {
        var pickDirErr = error && error.message ? error.message : String(error);
        if (restoreErrorEl) {
          restoreErrorEl.hidden = false;
          restoreErrorEl.textContent = pickDirErr;
        }
      } finally {
        pickingDialog = false;
      }
    });
  }

  if (restoreSubmitBtn) {
    restoreSubmitBtn.addEventListener('click', async function () {
      var restoreDirBlocked =
        restoreState.dirInspection &&
        restoreState.dirInspection.state !== 'missing' &&
        restoreState.dirInspection.state !== 'empty';
      if (busy || !restoreState.archivePath || restoreDirBlocked) {
        return;
      }
      var m = msg();
      var b = bridge();
      if (!b || typeof b.restoreProject !== 'function') {
        return;
      }
      if (restoreErrorEl) {
        restoreErrorEl.hidden = true;
        restoreErrorEl.textContent = '';
      }
      setBusy(true, 'restore');
      try {
        var res = await b.restoreProject({
          archivePath: restoreState.archivePath,
          targetRoot: restoreState.targetRoot || undefined,
        });
        if (res && !res.ok && !res.canceled) {
          var errMsg = res.message || m.restoreFailedFallback;
          if (restoreErrorEl) {
            restoreErrorEl.hidden = false;
            restoreErrorEl.textContent = errMsg;
          }
          if (restoreDialog && !restoreDialog.open) {
            showStatus(errMsg);
          }
        }
      } catch (error) {
        var catchMsg = error && error.message ? error.message : String(error);
        if (restoreErrorEl) {
          restoreErrorEl.hidden = false;
          restoreErrorEl.textContent = catchMsg;
        }
        if (restoreDialog && !restoreDialog.open) {
          showStatus(catchMsg);
        }
      } finally {
        setBusy(false, '');
      }
    });
  }

  var initialLocale = resolveInitialLocale();
  selectedSourceLocale = initialLocale;
  initTheme();
  applyUiLanguage(initialLocale, { notifyDesktop: false, instant: true });
  syncTemplateSelection(selectedTemplate);
  function syncAllSegIndicatorsInstant() {
    updateLocaleSegIndicator(true);
    updateUiLangSegIndicator(true);
  }
  function handleVisibilityChange() {
    if (!document.hidden) {
      syncAllSegIndicatorsInstant();
    }
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(syncAllSegIndicatorsInstant);
  } else {
    syncAllSegIndicatorsInstant();
  }
  window.addEventListener('resize', syncAllSegIndicatorsInstant);
  cleanupCallbacks.push(function () {
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', syncAllSegIndicatorsInstant);
    }
  });
  if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
    var vv = window.visualViewport;
    vv.addEventListener('resize', syncAllSegIndicatorsInstant);
    cleanupCallbacks.push(function () {
      if (typeof vv.removeEventListener === 'function') {
        vv.removeEventListener('resize', syncAllSegIndicatorsInstant);
      }
    });
  }
  document.addEventListener('visibilitychange', handleVisibilityChange);
  cleanupCallbacks.push(function () {
    if (typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  });
  if (typeof window.ResizeObserver === 'function') {
    if (localeSegGroup) {
      var segResizeObserver = new window.ResizeObserver(function () {
        updateLocaleSegIndicator(true);
      });
      segResizeObserver.observe(localeSegGroup);
      cleanupCallbacks.push(function () {
        if (typeof segResizeObserver.disconnect === 'function') {
          segResizeObserver.disconnect();
        }
      });
    }
    if (uiLangSegGroup) {
      var uiLangResizeObserver = new window.ResizeObserver(function () {
        updateUiLangSegIndicator(true);
      });
      uiLangResizeObserver.observe(uiLangSegGroup);
      cleanupCallbacks.push(function () {
        if (typeof uiLangResizeObserver.disconnect === 'function') {
          uiLangResizeObserver.disconnect();
        }
      });
    }
  }
  if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    void document.fonts.ready
      .then(function () {
        if (!cleanedUp) {
          syncAllSegIndicatorsInstant();
        }
      })
      .catch(function () {});
  }
  if (document.fonts && typeof document.fonts.addEventListener === 'function') {
    document.fonts.addEventListener('loadingdone', syncAllSegIndicatorsInstant);
    cleanupCallbacks.push(function () {
      if (typeof document.fonts.removeEventListener === 'function') {
        document.fonts.removeEventListener('loadingdone', syncAllSegIndicatorsInstant);
      }
    });
  }

  var desktop = bridge();
  if (desktop && typeof desktop.platform === 'string') {
    document.documentElement.dataset.platform = desktop.platform;
  }
  if (desktop && typeof desktop.onUiLanguageChanged === 'function') {
    var unsubscribeUiLang = desktop.onUiLanguageChanged(function (nextLang) {
      var resolved = negotiateLocale(nextLang);
      if (resolved && resolved !== activeLocale) {
        applyUiLanguage(resolved, { notifyDesktop: false });
      }
    });
    if (typeof unsubscribeUiLang === 'function') {
      cleanupCallbacks.push(unsubscribeUiLang);
    }
  }

  function runCleanupOnce() {
    if (cleanedUp) {
      return;
    }
    cleanedUp = true;
    for (var idx = 0; idx < cleanupCallbacks.length; idx += 1) {
      try {
        cleanupCallbacks[idx]();
      } catch {
        // ignore teardown errors
      }
    }
    cleanupCallbacks.length = 0;
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', runCleanupOnce);
    window.addEventListener('beforeunload', runCleanupOnce);
  }

  if (recentSearchInput) {
    recentSearchInput.addEventListener('input', function () {
      recentSearchQuery = recentSearchInput.value || '';
      renderRecentList(cachedRecentEntries);
    });
  }

  void refreshRecent();
})();
