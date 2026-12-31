import { pickText, type Locale } from '../../app/messages.js';
import type { DeploySyncPlatformView } from '../../data/types.js';

export interface DeploySyncCopy {
  readonly heading: string;
  readonly rootDirLabel: string;
  readonly rootDirHint: string;
  readonly desktopOnlyHint: string;
  readonly vaultUnavailableWarning: string;
  readonly readOnlyNotice: string;
  readonly platformLabels: Readonly<Record<DeploySyncPlatformView, string>>;
  readonly platformTabLabels: Readonly<Record<DeploySyncPlatformView, string>>;
  readonly fields: {
    readonly cfAccountId: string;
    readonly cfAccountIdPlaceholder: string;
    readonly cfProjectName: string;
    readonly cfProjectNamePlaceholder: string;
    readonly cfBranch: string;
    readonly cfEnvironment: string;
    readonly cfEnvProd: string;
    readonly cfEnvPreview: string;
    readonly cfApiToken: string;
    readonly ghOwner: string;
    readonly ghRepo: string;
    readonly ghBranch: string;
    readonly ghPublishDir: string;
    readonly ghDirRoot: string;
    readonly ghDirDocs: string;
    readonly ghToken: string;
    readonly ossRegion: string;
    readonly ossRegionPlaceholder: string;
    readonly ossBucket: string;
    readonly ossPrefix: string;
    readonly ossCustomDomain: string;
    readonly ossAkId: string;
    readonly ossAkSecret: string;
    readonly customDomainOptional: string;
    readonly customDomainPlaceholder: string;
  };
  readonly vault: {
    readonly title: string;
    readonly savedWithHint: string;
    readonly notSaved: string;
    readonly saveTargetBtn: string;
    readonly targetSavedOk: string;
    readonly saveTargetFailed: string;
    readonly saveSecretBtn: string;
    readonly replaceSecretBtn: string;
    readonly cancelEditBtn: string;
    readonly removeSecretBtn: string;
    readonly savedOk: string;
    readonly saveSecretErrors: {
      readonly badInput: string;
      readonly invalidCredentials: string;
      readonly encryptionUnavailable: string;
      readonly ioError: string;
      readonly fallback: string;
    };
  };
  readonly actions: {
    readonly checkPlanBtn: string;
    readonly checkingPlan: string;
    readonly syncNowBtn: string;
    readonly syncingBtn: string;
    readonly clearSnapshotsBtn: string;
    readonly rollbackBtn: string;
    readonly snapshotMissingTip: string;
  };
  readonly diffDialog: {
    readonly title: string;
    readonly confirmBtn: string;
    readonly cancelBtn: string;
    readonly summaryCounts: string;
    readonly safeDeleteNote: string;
    readonly targetUrlLabel: string;
    readonly firstManifestNote: string;
  };
  readonly rollbackDialog: {
    readonly title: string;
    readonly message: string;
    readonly confirmBtn: string;
    readonly cancelBtn: string;
  };
  readonly clearSnapshotsDialog: {
    readonly title: string;
    readonly message: string;
    readonly confirmBtn: string;
    readonly cancelBtn: string;
  };
  readonly phases: {
    readonly queued: string;
    readonly bundle: string;
    readonly hash: string;
    readonly upload: string;
    readonly finalize: string;
    readonly commit: string;
    readonly snapshot: string;
    readonly verify: string;
    readonly record: string;
    readonly rollback: string;
  };
  readonly errors: {
    readonly preflightFailed: string;
    readonly planFailed: string;
    readonly syncStartFailed: string;
    readonly rollbackStartFailed: string;
    readonly clearSnapshotsFailed: string;
    readonly taskLocked: string;
    readonly syncInProgress: string;
    readonly vaultMissing: string;
    readonly pollLost: string;
  };
  readonly history: {
    readonly title: string;
    readonly empty: string;
    readonly snapshotsNote: string;
    readonly verifyLabels: Readonly<
      Record<'passed' | 'warnings' | 'failed' | 'unverified', string>
    >;
  };
  readonly result: {
    readonly syncOk: string;
    readonly rollbackOk: string;
    readonly syncSummary: string;
  };
}

const DEPLOY_SYNC_COPY: Readonly<Record<Locale, DeploySyncCopy>> = {
  'zh-CN': {
    heading: '同步上线',
    rootDirLabel: '网站根目录（包含 index.html）',
    rootDirHint: '自动封装单语言根入口或多语言大门页及托管配置文件，直接对应正式导出的外层文件夹。',
    desktopOnlyHint:
      '平台密钥安全保险箱与加密同步仅在桌面端软件中可用；网页模式下请改用导出 ZIP 手动上传。',
    vaultUnavailableWarning: '当前系统未启用加密凭证保险箱，为保障账号安全已禁止保存密钥。',
    readOnlyNotice: '当前站点处于只读保护中，保存平台配置与同步操作已暂停。',
    platformLabels: {
      'cloudflare-pages': 'Cloudflare Pages',
      'github-pages': 'GitHub Pages',
      'alibaba-oss': '阿里云 OSS',
    },
    platformTabLabels: {
      'cloudflare-pages': 'Cloudflare',
      'github-pages': 'GitHub',
      'alibaba-oss': '阿里云 OSS',
    },
    fields: {
      cfAccountId: '账号 ID',
      cfAccountIdPlaceholder: '填写 Cloudflare 账号 ID',
      cfProjectName: 'Pages 项目名',
      cfProjectNamePlaceholder: '填写 Pages 项目名',
      cfBranch: '生产分支',
      cfEnvironment: '发布环境',
      cfEnvProd: '正式站',
      cfEnvPreview: '预览站',
      cfApiToken: 'API 令牌',
      ghOwner: '仓库所有者',
      ghRepo: '仓库名',
      ghBranch: '发布分支',
      ghPublishDir: '发布目录',
      ghDirRoot: '/（根目录）',
      ghDirDocs: '/docs 目录',
      ghToken: '访问令牌',
      ossRegion: '地域标识',
      ossRegionPlaceholder: '填写阿里云 OSS 地域标识',
      ossBucket: '存储桶名称',
      ossPrefix: '子目录前缀（可选）',
      ossCustomDomain: '自定义域名（建议填写）',
      ossAkId: '访问密钥编号（AccessKey ID）',
      ossAkSecret: '访问密钥（AccessKey Secret）',
      customDomainOptional: '自定义域名（可选）',
      customDomainPlaceholder: '填写自定义域名（可选）',
    },
    vault: {
      title: '平台凭证',
      savedWithHint: '已加密（{hint}）',
      notSaved: '尚未保存平台凭证',
      saveTargetBtn: '保存目标配置',
      targetSavedOk: '目标配置已保存。',
      saveTargetFailed: '保存平台配置失败，请检查填写内容（不能包含密钥文本）。',
      saveSecretBtn: '保存凭证',
      replaceSecretBtn: '更换凭证',
      cancelEditBtn: '取消更换',
      removeSecretBtn: '移除凭证',
      savedOk: '已加密存入系统凭证保险箱。',
      saveSecretErrors: {
        badInput: '平台档案格式无效，请刷新页面后重试。',
        invalidCredentials: '凭证格式有误或存在空字段，请完整填写后再保存。',
        encryptionUnavailable: '当前系统未启用加密凭证保险箱，无法保存密钥。',
        ioError: '写入本机加密保险箱文件失败，请检查磁盘空间与权限。',
        fallback: '保存凭证失败，请检查输入后重试。',
      },
    },
    actions: {
      checkPlanBtn: '检查权限与变动',
      checkingPlan: '正在核对平台与变动…',
      syncNowBtn: '确认同步上线',
      syncingBtn: '正在同步…',
      clearSnapshotsBtn: '清空本地快照',
      rollbackBtn: '切回此版',
      snapshotMissingTip: '对应本地快照已被清理，无法切回',
    },
    diffDialog: {
      title: '确认同步清单与上线',
      confirmBtn: '开始同步上线',
      cancelBtn: '取消',
      summaryCounts:
        '本次将新增 {added} 项、更新 {updated} 项、清理 {deleted} 项失效旧文件，跳过 {unchanged} 项未改动文件。',
      safeDeleteNote:
        '安全保护：仅清理 Light Studio（光影工坊）专属清单登记的失效文件，仓库或存储桶里原有的其他文件绝不会被触碰。',
      targetUrlLabel: '预计上线网址',
      firstManifestNote: '首次同步会记录受管文件清单，不影响同目录原有其他文件。',
    },
    rollbackDialog: {
      title: '确认切回历史版本',
      message: '将按选中的历史记录把线上站点恢复到对应版本，并自动核验公网访问结果。',
      confirmBtn: '确认切回',
      cancelBtn: '取消',
    },
    clearSnapshotsDialog: {
      title: '清空阿里云本地恢复快照？',
      message:
        '清空后将无法从本地退回此前保留的阿里云 OSS 历史版本（不影响已在阿里云线上的当前站点）。',
      confirmBtn: '确认清空',
      cancelBtn: '取消',
    },
    phases: {
      queued: '排队准备中…',
      bundle: '收集正式导出文件…',
      hash: '核对文件指纹与线上清单…',
      upload: '增量上传改动文件…',
      finalize: '提交并激活线上版本…',
      commit: '生成版本提交…',
      snapshot: '保存本地恢复快照…',
      verify: '巡检线上访问结果…',
      record: '写入上线档案单…',
      rollback: '恢复选定历史版本…',
    },
    errors: {
      preflightFailed: '平台连接与权限核对失败，请确认账号参数与网络后重试。',
      planFailed: '计算待同步变动清单失败，请确认平台配置与权限后重试。',
      syncStartFailed: '发起同步任务失败，请确认没有正在进行的构建或发布后再试。',
      rollbackStartFailed: '发起退回历史版本失败，请确认对应平台配置与凭证仍存在。',
      clearSnapshotsFailed: '清空本地恢复快照失败，请稍后重试。',
      taskLocked: '当前已有构建、发布或同步任务正在执行，请等待完成后重试。',
      syncInProgress: '已有同步或退版任务正在进行，请等待当前任务完成。',
      vaultMissing: '尚未在本机保险箱找到该平台的加密凭证，请先保存凭证。',
      pollLost: '查询同步任务进度时连接中断，请刷新上线记录核对结果。',
    },
    history: {
      title: '最近上线档案与版本切回',
      empty: '尚未记录过平台上线。',
      snapshotsNote: '阿里云本地恢复快照：共 {count} 份（{size}）',
      verifyLabels: {
        passed: '公网巡检通过',
        warnings: '巡检有提醒',
        failed: '巡检异常',
        unverified: '未巡检',
      },
    },
    result: {
      syncOk: '已完成同步并记入上线档案单。',
      rollbackOk: '已恢复至选定历史版本并更新上线档案单。',
      syncSummary: '上传 {uploaded} 项 · 清理 {deleted} 项',
    },
  },
  'zh-TW': {
    heading: '同步上線',
    rootDirLabel: '網站根目錄（包含 index.html）',
    rootDirHint:
      '自動封裝單語根入口或多語入口頁、.nojekyll 與 _headers，對應正式匯出的外層資料夾。',
    desktopOnlyHint:
      '平台金鑰保險箱與加密同步僅在桌面端軟體中可用；網頁模式請改為匯出 ZIP 手動上傳。',
    vaultUnavailableWarning: '目前系統未啟用加密憑證保險箱，為保障帳號安全已禁止儲存金鑰。',
    readOnlyNotice: '目前網站處於唯讀保護中，儲存配置與同步操作已停用。',
    platformLabels: {
      'cloudflare-pages': 'Cloudflare Pages',
      'github-pages': 'GitHub Pages',
      'alibaba-oss': '阿里雲 OSS',
    },
    platformTabLabels: {
      'cloudflare-pages': 'Cloudflare',
      'github-pages': 'GitHub',
      'alibaba-oss': '阿里雲 OSS',
    },
    fields: {
      cfAccountId: '帳號 ID',
      cfAccountIdPlaceholder: '填寫 Cloudflare 帳號 ID',
      cfProjectName: 'Pages 專案名稱',
      cfProjectNamePlaceholder: '填寫 Pages 專案名稱',
      cfBranch: '生產分支',
      cfEnvironment: '發布環境',
      cfEnvProd: '正式站',
      cfEnvPreview: '預覽站',
      cfApiToken: 'API 權杖',
      ghOwner: '倉庫擁有者',
      ghRepo: '倉庫名稱',
      ghBranch: '發布分支',
      ghPublishDir: '發布目錄',
      ghDirRoot: '/（根目錄）',
      ghDirDocs: '/docs 目錄',
      ghToken: '存取權杖',
      ossRegion: '地域代碼',
      ossRegionPlaceholder: '填寫阿里雲 OSS 地域代碼',
      ossBucket: '儲存桶名稱',
      ossPrefix: '子目錄前綴（可選）',
      ossCustomDomain: '自訂網域（建議填寫）',
      ossAkId: '存取金鑰編號（AccessKey ID）',
      ossAkSecret: '存取金鑰（AccessKey Secret）',
      customDomainOptional: '自訂網域（可選）',
      customDomainPlaceholder: '填寫自訂網域（可選）',
    },
    vault: {
      title: '平台憑證',
      savedWithHint: '已加密（{hint}）',
      notSaved: '尚未儲存平台憑證',
      saveTargetBtn: '儲存目標配置',
      targetSavedOk: '目標配置已儲存。',
      saveTargetFailed: '儲存平台配置失敗，請檢查填寫內容（不可包含金鑰文本）。',
      saveSecretBtn: '儲存憑證',
      replaceSecretBtn: '更換憑證',
      cancelEditBtn: '取消更換',
      removeSecretBtn: '移除憑證',
      savedOk: '已加密存入系統憑證保險箱。',
      saveSecretErrors: {
        badInput: '平台檔案格式無效，請重新整理後再試。',
        invalidCredentials: '憑證格式有誤或有空白欄位，請完整填寫後再儲存。',
        encryptionUnavailable: '目前系統未啟用加密憑證保險箱，無法儲存金鑰。',
        ioError: '寫入本機加密保險箱檔案失敗，請檢查磁碟空間與權限。',
        fallback: '儲存憑證失敗，請檢查輸入後重試。',
      },
    },
    actions: {
      checkPlanBtn: '檢查權限與變動',
      checkingPlan: '正在核對平台與變動…',
      syncNowBtn: '確認同步上線',
      syncingBtn: '正在同步…',
      clearSnapshotsBtn: '清空本機快照',
      rollbackBtn: '切回此版',
      snapshotMissingTip: '對應本機快照已被清理，無法切回',
    },
    diffDialog: {
      title: '確認同步清單與上線',
      confirmBtn: '開始同步上線',
      cancelBtn: '取消',
      summaryCounts:
        '本次將新增 {added} 項、更新 {updated} 項、清理 {deleted} 項失效舊檔，略過 {unchanged} 項未變動檔案。',
      safeDeleteNote:
        '安全保護：僅清理 Light Studio（光影工坊）專屬清單登記的失效檔案，倉庫或儲存桶原有其他檔案絕不被觸碰。',
      targetUrlLabel: '預計上線網址',
      firstManifestNote: '首次同步會紀錄受管檔案清單，不影響同目錄原有其他檔案。',
    },
    rollbackDialog: {
      title: '確認切回歷史版本',
      message: '將依所選歷史紀錄將線上網站還原至對應版本，並自動核驗公網存取狀態。',
      confirmBtn: '確認切回',
      cancelBtn: '取消',
    },
    clearSnapshotsDialog: {
      title: '清空阿里雲本機還原快照？',
      message:
        '清空後將無法從本機切回此前保留的阿里雲 OSS 歷史版本（不影響目前已在線上執行的網站）。',
      confirmBtn: '確認清空',
      cancelBtn: '取消',
    },
    phases: {
      queued: '排隊準備中…',
      bundle: '整理正式匯出檔案…',
      hash: '核對檔案指紋與線上清單…',
      upload: '增量上傳變動檔案…',
      finalize: '提交並啟用線上版本…',
      commit: '建立版本提交…',
      snapshot: '儲存本機還原快照…',
      verify: '巡檢線上存取結果…',
      record: '寫入上線檔案單…',
      rollback: '還原選定歷史版本…',
    },
    errors: {
      preflightFailed: '平台連線與權限核對失敗，請確認帳號參數與網路後重試。',
      planFailed: '計算待同步變動清單失敗，請確認平台配置與權限後重試。',
      syncStartFailed: '發起同步任務失敗，請確認沒有正在執行的建置或發布後再試。',
      rollbackStartFailed: '發起切回歷史版本失敗，請確認對應平台配置與憑證仍存在。',
      clearSnapshotsFailed: '清空本機還原快照失敗，請稍後重試。',
      taskLocked: '目前已有建置、發布或同步任務正在執行，請等待完成後重試。',
      syncInProgress: '已有同步或切版任務正在進行，請等待目前任務完成。',
      vaultMissing: '尚未在本機保險箱找到該平台的加密憑證，請先儲存憑證。',
      pollLost: '查詢同步任務進度時連線中斷，請重新整理上線紀錄核對結果。',
    },
    history: {
      title: '最近上線檔案與版本切回',
      empty: '尚未紀錄平台同步上線。',
      snapshotsNote: '阿里雲本機還原快照：共 {count} 份（{size}）',
      verifyLabels: {
        passed: '公網巡檢通過',
        warnings: '巡檢有提醒',
        failed: '巡檢異常',
        unverified: '未巡檢',
      },
    },
    result: {
      syncOk: '已完成同步並記入上線檔案單。',
      rollbackOk: '已恢復至選定歷史版本並更新上線檔案單。',
      syncSummary: '上傳 {uploaded} 項 · 清理 {deleted} 項',
    },
  },
  en: {
    heading: 'Cloud Sync',
    rootDirLabel: 'Site root folder (contains index.html)',
    rootDirHint:
      'Packages single-locale root or multi-locale gateway index.html, .nojekyll, and _headers automatically.',
    desktopOnlyHint:
      'Encrypted credential vault and cloud sync are only available in the desktop app. Use ZIP export in browser mode.',
    vaultUnavailableWarning:
      'OS credential encryption is unavailable here; saving secrets is blocked to prevent plaintext storage.',
    readOnlyNotice: 'Read-only lock active: saving targets and syncing are disabled.',
    platformLabels: {
      'cloudflare-pages': 'Cloudflare Pages',
      'github-pages': 'GitHub Pages',
      'alibaba-oss': 'Alibaba Cloud OSS',
    },
    platformTabLabels: {
      'cloudflare-pages': 'Cloudflare',
      'github-pages': 'GitHub',
      'alibaba-oss': 'Alibaba OSS',
    },
    fields: {
      cfAccountId: 'Account ID',
      cfAccountIdPlaceholder: 'Enter Cloudflare Account ID',
      cfProjectName: 'Pages project name',
      cfProjectNamePlaceholder: 'Enter Pages project name',
      cfBranch: 'Production branch',
      cfEnvironment: 'Environment',
      cfEnvProd: 'Production',
      cfEnvPreview: 'Preview',
      cfApiToken: 'API token',
      ghOwner: 'Repository owner',
      ghRepo: 'Repository name',
      ghBranch: 'Publish branch',
      ghPublishDir: 'Publish folder',
      ghDirRoot: '/ (root)',
      ghDirDocs: '/docs folder',
      ghToken: 'Access token',
      ossRegion: 'Region ID',
      ossRegionPlaceholder: 'Enter Alibaba Cloud OSS region ID',
      ossBucket: 'Bucket name',
      ossPrefix: 'Key prefix (optional)',
      ossCustomDomain: 'Custom domain (recommended)',
      ossAkId: 'AccessKey ID',
      ossAkSecret: 'AccessKey Secret',
      customDomainOptional: 'Custom domain (optional)',
      customDomainPlaceholder: 'Enter custom domain (optional)',
    },
    vault: {
      title: 'Credentials',
      savedWithHint: 'Encrypted ({hint})',
      notSaved: 'No credentials stored yet',
      saveTargetBtn: 'Save target config',
      targetSavedOk: 'Target settings saved.',
      saveTargetFailed: 'Failed to save target settings (make sure no secrets are included).',
      saveSecretBtn: 'Save credentials',
      replaceSecretBtn: 'Replace secret',
      cancelEditBtn: 'Cancel',
      removeSecretBtn: 'Remove',
      savedOk: 'Saved in OS encrypted vault.',
      saveSecretErrors: {
        badInput: 'Invalid vault profile format; reload and try again.',
        invalidCredentials: 'Credentials are empty or malformed; check all fields.',
        encryptionUnavailable: 'OS credential encryption is unavailable here; cannot save secrets.',
        ioError: 'Failed to write the local encrypted vault file; check disk permissions.',
        fallback: 'Could not save credentials; verify inputs and retry.',
      },
    },
    actions: {
      checkPlanBtn: 'Check permissions & diff',
      checkingPlan: 'Checking target & diff…',
      syncNowBtn: 'Sync online',
      syncingBtn: 'Syncing…',
      clearSnapshotsBtn: 'Clear local snapshots',
      rollbackBtn: 'Restore',
      snapshotMissingTip: 'Local snapshot was cleared; restore unavailable',
    },
    diffDialog: {
      title: 'Confirm file changes & sync',
      confirmBtn: 'Start sync',
      cancelBtn: 'Cancel',
      summaryCounts:
        'Will add {added}, update {updated}, remove {deleted} obsolete managed files, and skip {unchanged} unchanged files.',
      safeDeleteNote:
        'Safety guard: only obsolete files listed in Light Studio manifest are removed; unrelated files stay untouched.',
      targetUrlLabel: 'Target URL',
      firstManifestNote: 'First sync records a managed file list without touching unrelated files.',
    },
    rollbackDialog: {
      title: 'Confirm restore',
      message:
        'Restore the live site to the selected historical version and re-verify the public URL.',
      confirmBtn: 'Restore version',
      cancelBtn: 'Cancel',
    },
    clearSnapshotsDialog: {
      title: 'Clear local Alibaba OSS snapshots?',
      message:
        'Clearing removes your local rollback snapshots for OSS. The currently live site on OSS is not affected.',
      confirmBtn: 'Clear snapshots',
      cancelBtn: 'Cancel',
    },
    phases: {
      queued: 'Queued…',
      bundle: 'Collecting release bundle…',
      hash: 'Comparing checksums & manifest…',
      upload: 'Uploading changed files…',
      finalize: 'Finalizing live deployment…',
      commit: 'Creating Git commit…',
      snapshot: 'Saving local restore snapshot…',
      verify: 'Verifying public URL…',
      record: 'Recording in deployments ledger…',
      rollback: 'Restoring selected version…',
    },
    errors: {
      preflightFailed: 'Platform check failed; verify credentials, permissions, and network.',
      planFailed: 'Could not calculate file changes; verify settings and permissions.',
      syncStartFailed: 'Could not start sync task; ensure no build or publish is running.',
      rollbackStartFailed: 'Could not start restore; verify target config and stored secret.',
      clearSnapshotsFailed: 'Failed to clear local snapshots; try again later.',
      taskLocked: 'Another build, publish, or sync task is currently running.',
      syncInProgress: 'A sync or restore task is already in progress.',
      vaultMissing: 'No encrypted secret found in the OS vault for this platform.',
      pollLost: 'Lost connection while checking task progress; refresh history to verify.',
    },
    history: {
      title: 'Recent sync history & restore',
      empty: 'No platform sync recorded yet.',
      snapshotsNote: 'OSS local restore snapshots: {count} ({size})',
      verifyLabels: {
        passed: 'Live check passed',
        warnings: 'Passed with warnings',
        failed: 'Live check failed',
        unverified: 'Unverified',
      },
    },
    result: {
      syncOk: 'Synced and recorded in deployments ledger.',
      rollbackOk: 'Restored selected release and updated ledger.',
      syncSummary: 'Uploaded {uploaded} · Cleaned {deleted}',
    },
  },
  ja: {
    heading: 'クラウド同期公開',
    rootDirLabel: 'サイトルートフォルダー（index.html を含む層）',
    rootDirHint:
      '単言語ルートまたは多言語入口ページ・.nojekyll・_headers を自動構成して同期します。',
    desktopOnlyHint:
      '認証金庫とクラウド同期はデスクトップアプリ専用です。ブラウザーモードでは ZIP 出力をご利用ください。',
    vaultUnavailableWarning:
      'OS の暗号化キーストアが利用できないため、平文保存を防ぐため認証情報の保存は無効です。',
    readOnlyNotice: '読み取り専用ロック中のため、設定保存と同期は無効です。',
    platformLabels: {
      'cloudflare-pages': 'Cloudflare Pages',
      'github-pages': 'GitHub Pages',
      'alibaba-oss': 'Alibaba Cloud OSS',
    },
    platformTabLabels: {
      'cloudflare-pages': 'Cloudflare',
      'github-pages': 'GitHub',
      'alibaba-oss': 'Alibaba OSS',
    },
    fields: {
      cfAccountId: 'アカウント ID',
      cfAccountIdPlaceholder: 'Cloudflare アカウント ID を入力',
      cfProjectName: 'Pages プロジェクト名',
      cfProjectNamePlaceholder: 'Pages プロジェクト名を入力',
      cfBranch: '本番ブランチ',
      cfEnvironment: '公開環境',
      cfEnvProd: '本番サイト',
      cfEnvPreview: 'プレビュー',
      cfApiToken: 'API トークン',
      ghOwner: 'リポジトリ所有者',
      ghRepo: 'リポジトリ名',
      ghBranch: '公開ブランチ',
      ghPublishDir: '公開ディレクトリ',
      ghDirRoot: '/（ルート）',
      ghDirDocs: '/docs フォルダー',
      ghToken: 'アクセストークン',
      ossRegion: 'リージョン ID',
      ossRegionPlaceholder: 'Alibaba Cloud OSS リージョン ID を入力',
      ossBucket: 'バケット名',
      ossPrefix: 'パスプレフィックス（任意）',
      ossCustomDomain: 'カスタムドメイン（推奨）',
      ossAkId: 'アクセスキー ID（AccessKey ID）',
      ossAkSecret: 'アクセスキーシークレット（AccessKey Secret）',
      customDomainOptional: 'カスタムドメイン（任意）',
      customDomainPlaceholder: 'カスタムドメインを入力（任意）',
    },
    vault: {
      title: '認証情報',
      savedWithHint: '暗号化済み（{hint}）',
      notSaved: '認証情報は未保存です',
      saveTargetBtn: '公開先設定を保存',
      targetSavedOk: '公開先設定を保存しました。',
      saveTargetFailed: '設定の保存に失敗しました（秘密情報が含まれていないか確認してください）。',
      saveSecretBtn: '認証情報を保存',
      replaceSecretBtn: '入れ替える',
      cancelEditBtn: 'キャンセル',
      removeSecretBtn: '削除',
      savedOk: 'OS の暗号化金庫に保存しました。',
      saveSecretErrors: {
        badInput: 'プロファイル形式が不正です。再読み込みしてやり直してください。',
        invalidCredentials: '認証情報が空または形式不正です。入力内容を確認してください。',
        encryptionUnavailable: 'OS の暗号化金庫が利用できないため保存できません。',
        ioError: '暗号化金庫ファイルの書き込みに失敗しました。権限と空き容量を確認してください。',
        fallback: '認証情報の保存に失敗しました。入力を確認して再試行してください。',
      },
    },
    actions: {
      checkPlanBtn: '権限と差分を確認',
      checkingPlan: '権限と差分を確認中…',
      syncNowBtn: '同期して公開',
      syncingBtn: '同期中…',
      clearSnapshotsBtn: 'ローカルスナップショット削除',
      rollbackBtn: 'この版へ戻す',
      snapshotMissingTip: 'ローカルスナップショットが削除済みのため戻せません',
    },
    diffDialog: {
      title: '同期差分と公開の確認',
      confirmBtn: '同期を開始',
      cancelBtn: 'キャンセル',
      summaryCounts:
        '追加 {added} 件・更新 {updated} 件・旧ファイル削除 {deleted} 件（変更なし {unchanged} 件はスキップ）。',
      safeDeleteNote:
        '安全保護：Light Studio 管理リスト内の古いファイルのみ削除し、既存の関係ないファイルには一切触れません。',
      targetUrlLabel: '公開予定 URL',
      firstManifestNote:
        '初回同期時に管理対象リストを記録します。関係ない既存ファイルは保持されます。',
    },
    rollbackDialog: {
      title: '以前のバージョンへ戻す確認',
      message: '選択した履歴の状態でサイトを復元し、公開 URL を自動検証します。',
      confirmBtn: '復元する',
      cancelBtn: 'キャンセル',
    },
    clearSnapshotsDialog: {
      title: 'OSS ローカル復元スナップショットを削除しますか？',
      message:
        '削除するとローカルからの OSS ロールバックができなくなります（公開中の OSS サイトには影響しません）。',
      confirmBtn: '削除する',
      cancelBtn: 'キャンセル',
    },
    phases: {
      queued: '待機中…',
      bundle: '公開用ファイルを収集中…',
      hash: 'ファイルハッシュと差分を確認中…',
      upload: '変更ファイルをアップロード中…',
      finalize: '本番デプロイを確定中…',
      commit: 'Git コミットを作成中…',
      snapshot: 'ローカル復元スナップショットを保存中…',
      verify: '公開 URL を検証中…',
      record: '公開台帳へ記録中…',
      rollback: '選択したバージョンへ復元中…',
    },
    errors: {
      preflightFailed: '接続・権限チェックに失敗しました。設定とネットワークを確認してください。',
      planFailed: '変更差分の計算に失敗しました。設定と権限を確認してください。',
      syncStartFailed: '同期を開始できませんでした。他のビルドや公開が完了してからお試しください。',
      rollbackStartFailed:
        '復元を開始できませんでした。公開先設定と保存済み認証情報を確認してください。',
      clearSnapshotsFailed: 'ローカルスナップショットの削除に失敗しました。',
      taskLocked: '現在ほかのビルド・公開・同期処理が実行中です。完了後にお試しください。',
      syncInProgress: 'すでに同期または復元タスクが実行中です。',
      vaultMissing: 'この公開先の暗号化認証情報が見つかりません。先に保存してください。',
      pollLost: '進捗確認中に接続が切れました。履歴を更新して結果を確認してください。',
    },
    history: {
      title: '最近の公開履歴と復元',
      empty: '同期公開の履歴はまだありません。',
      snapshotsNote: 'OSS ローカル復元スナップショット：{count} 件（{size}）',
      verifyLabels: {
        passed: '公開チェック合格',
        warnings: '注意あり',
        failed: '公開チェック異常',
        unverified: '未検証',
      },
    },
    result: {
      syncOk: '同期を完了し、公開台帳に記録しました。',
      rollbackOk: '選択したバージョンへ復元しました。',
      syncSummary: 'アップロード {uploaded} 件 · 削除 {deleted} 件',
    },
  },
};

export function deploySyncCopy(lang?: Locale): DeploySyncCopy {
  return pickText(DEPLOY_SYNC_COPY, lang);
}
