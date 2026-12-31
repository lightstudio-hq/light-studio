# Studio 本机 HTTP 接口（阶段 2 第一波）

> 依据：`ARCHITECTURE.md` §11.1（四层边界）、§11.2（三条安全约定）、`docs/specs/skill-commands.md` §3（信封与退出码）。
> 本文只冻结**路径、方法、载荷形状、错误码与 SSE 事件**；业务语义仍在各契约里。B 树按本文实现服务，C 树按本文写 mock。

## 1. 地址与鉴权

- 只 bind `127.0.0.1`，端口由服务启动时选空闲端口；开发期 Vite 在 `4317`，把 `/api` 反代到服务端口。
- 启动时生成一次性 token，写入 `<项目>/.studio/session.json`（`{ token, pid, startedAt, port }`，`git` 忽略）。
- 每个请求必须带 `x-psb-token`；缺失/不符 → `401 { ok: false, errorKind: 'precondition', reason: 'token' }`。
- 校验 `Origin` 与 `Sec-Fetch-Site`：非同源 → `403 { ok: false, errorKind: 'precondition', reason: 'origin' }`。
- 写操作只接受 `POST` + `Content-Type: application/json`。
- **启动**：`pnpm studio --project <dir> [--port <n>]` 起服务（根脚本转发 `apps/studio` 的 `serve`；`scripts/serve.mjs` 用 Vite 的 SSR 加载器跑 `src/server/main.ts`，不引 `tsx` / `ts-node`、不加构建步骤，见 `ADR-0021` D-111）；界面另起 `pnpm --filter @psb/studio dev`（`4317`，`/api` 反代到服务端口）。相对 `--project` 按调用者目录解析（`INIT_CWD`）；启动前校验目标含 `project.json`，不满足直接退出 2，不建 `.studio/`、不监听端口（`ADR-0022` D-116）。
- 桌面壳（阶段 3）：`apps/desktop` 以子进程拉起同一个 `scripts/serve.mjs`（`ELECTRON_RUN_AS_NODE=1`，只传 `--project`，端口由内核选），读 `session.json` 并校验 `pid` 后经 preload 同步交给界面；窗口只加载 `http://127.0.0.1:<port>`（`ADR-0028` D-145 / D-147）。浏览器与 e2e 的启动方式不变。
- **生产模式（安装包，`ADR-0029`）**：壳起 `resources/kernel/server.mjs`（`ELECTRON_RUN_AS_NODE=1`，传 `--project` 与 `--ui-dir`），内核在**同一个** `127.0.0.1:<port>` 提供 `resources/ui` 的静态文件与 `index.html` 兜底；非 `/api/*` 的 GET 不再经过 Vite，`/api/*` 的鉴权与路由完全不变。生产界面没有 `VITE_STUDIO_PROJECT`，壳在开窗前调 `POST /api/open { root }`；预览 iframe 的 `x-psb-token` 由壳按 origin 只对 `http://127.0.0.1:<port>/api/preview/*` 注入。端口仍由内核 `listen(0)` 选，壳只读 `session.json`，不占 4317。
- 令牌怎么进界面：宿主（Electron 壳 / 开发工具）读 `session.json` 后写 `sessionStorage` 的 `psb.studio.token`；开发期 Vite 反代从同一个文件读端口与令牌，替 `/api/**` 补 `x-psb-token`——`/api/preview/...` 是 iframe 地址，浏览器不会给 iframe 请求加自定义头，预览只能靠反代补。健康载荷**不回传** token（它本身就要令牌才能访问）。

## 2. 信封

成功：`{ ok: true, value: <载荷> }`；失败：`{ ok: false, errorKind, diagnostics? }`。
`errorKind` 取值与 `skill-commands.md` §3.4 一致（`usage` / `precondition` / `schema` / `diagnostics` / `readonly` / `locked` / `env` / `internal` / `version`）。HTTP 状态码：业务失败统一 `200`（界面按 `errorKind` 分支），仅鉴权/路由错误用 `401/403/404`，请求体超过 `1 MiB` 上限时返回 `413` 并附 `Connection: close`。

## 3. 路由

| 方法 | 路径 | 请求 | 成功载荷 |
| --- | --- | --- | --- |
| `GET` | `/api/health` | — | `{ version, appVersion, startedAt, runtimeMode, projectInitialized, locked, memoryRssBytes }`（`runtimeMode` 为 `'desktop' \| 'server'`；`locked` 只读探测且不可读/损坏锁按 G2-14 视为 `true`；严禁泄露宿主路径、口令、令牌或锁持有者细节，ADR-0116 / D-317） |
| `POST` | `/api/open` | `{ root: string }` | `{ root, project, counts: { pages, works, collections, assets } }` |
| `GET` | `/api/state` | — | `{ root, project, lock: LockSnapshot \| null, lockUnreadable: boolean, counts, works?: WorkSummary[], pages?: PageSummary[], assets?: AssetSummary[], collections?: CollectionSummary[], problems?: StateProblem[] }`（`.lock` 存在但损坏/不可读时返回 `lock: null, lockUnreadable: true`；`StateProblem = { path, expected }`：坏内容文件被跳过时的提示，见 ADR-0023；`path` 相对项目根）（`project.settings` 投影含 `defaultLightbox: boolean`（缺省 `false`，ADR-0104 / D-305）与 `localeSwitcher: 'header-dropdown' | 'header-inline' | 'footer' | 'hidden'`（缺省 `'header-dropdown'`，ADR-0105 / D-306）；只读投影：`WorkSummary = { id, kind, title, titleLocalized?, badge, coverAssetId, withdrawn }`，`badge` 第一波恒 `idle`，`withdrawn: boolean` 原样投影作品撤下态，`coverAssetId: string \| null` 是**派生投影**——单图 = 该作品 `assetId`、组照 = 属于 `members` 的 `coverAssetId` 否则回退 `members[0] ?? null`（ADR-0057 / D-196，缩略图字节仍走 `/api/asset/:id/image`）；`PageSummary = { id, kind, parentId, title, titleLocalized?, intro, order, inNavigation, withdrawn }`（`parentId` 与 `title` / `intro` 同为 PageSchema 值的原样投影——`title` 在 schema 里是纯字符串、`titleLocalized?` 为可选多语言标题映射、`intro` 是本地化映射，界面列表取源语言那条显示；`inNavigation` 是**派生投影**：按 `Project.navigation` 计算 `navigation.some(e => e.pageId === page.id)`，`Page.inNavigation` 字段保留但不再是权威，ADR-0057 / D-196）；`AssetSummary = { id, path, mime, width, height, rawWidth, rawHeight, rotation, focalPoint?, ambientColors?, sha256, title, titleLocalized?, importedAt, text, locationName?, exif, params, rating?, pickFlag? }`（`importedAt`/`text`/`exif`/`params` 由 ADR-0094 / D-284 补全，`locationName?` 为手填文字地名，其中 `exif.location` 强制 `null`；`rating?`/`pickFlag?` 由 ADR-0102 补全；`rotation` 默认 `0`，`rawWidth`/`rawHeight` 为原片未手动旋转宽高，顶层 `width`/`height` 按 `effectiveAssetDimensions` 投影为旋正后的有效宽高，并按需透出 `focalPoint?` 与 `ambientColors?`，ADR-0104 / D-305；`titleLocalized?` 由 ADR-0117 / D-318 补全）；`CollectionSummary = { id, parentId, name, nameLocalized?, order, memberCount, workIds, withdrawn }`，`workIds` 是合集内的作品引用，`withdrawn: boolean` 原样投影合集撤下态（与 `collections.json` 同源只读投影）） |
| `POST` | `/api/save` | `{ kind: 'page' \| 'work' \| 'collection' \| 'project' \| 'asset', id: string, patch: object }` | `{ savedAt, revision }` |
| `POST` | `/api/check` | `{ level: 'save' \| 'publish' }` | `{ report, conclusions }`（形状同 CLI 信封的 `value`） |
| `POST` | `/api/build` | `{ allowPartial?: boolean }` | `202 { taskId }`（进度走 SSE，亦可通过 `GET /api/tasks/:taskId` 对账） |
| `POST` | `/api/publish` | `{}`（body 可省略；**不接受任何参数**） | `202 { taskId }`（进度走 SSE，事件形状同 build；服务端内部调 `runPublish`——**强制重建**并发布到 `dist/<locale>/`，`task.done` 的 `artifacts` 是各语言正式目录；发布不更新 `.preview/`，`task.done.ok` 时**不发** `preview.ready`。发布语义（含 `--exclude` 与逐件留档）以 `skill-commands.md` §5.4 为准，本路由不透传任何发布参数；同一时刻最多一个发布任务，发布已在跑时第二个请求给 `precondition` / `publish-in-progress`） |
| `GET` | `/api/tasks/:taskId` | — | `{ taskId, kind, status: 'queued' \| 'running' \| 'done' \| 'failed', phase?, done?, total?, ok?, errorKind?, buildId?, artifacts?, diagnostics?, reason?, stderrTail?, lock? }`（有界保留最近 64 个构建/发布/同步任务状态，供 SSE 断线重连后对账；未命中给 `precondition` / `not-found`） |
| `GET` | `/api/publish-record` | —（query 一律忽略） | `PublishRecord`（形状 = `build-output.md` §10 的七个字段；按 `project.site.locales` 顺序取第一份存在的 `dist/<locale>/publish-record.json`——一次发布各语言记录的 `publishId` 相同，取哪份等价；没有发布过给 `precondition` / `not-found`） |
| `POST` | `/api/export` | `{}`（body 可省略；**不接受任何参数**，与 `/api/publish` 同款纪律） | `{ out, files, bytes }`（`out` 是导出 zip 的绝对路径，`files` 是打包条目数，`bytes` 是 zip 字节数；落 `<project>/exports/site-<时间戳>.zip`，重名加序号永不覆盖；不取 `.lock`，打包的是 `dist/` 产物快照；服务端调 skill-cli 的 `runExport`，与 `psb export` 共用同一实现，ADR-0050 / D-189。`dist/` 缺失给 `precondition` / `dist-missing`，盘写不了给 `env`；同步直回，不建任务流） |
| `POST` | `/api/check-export` | `{}`（body 可省略；**不接受任何参数**） | `{ status, dist, artifacts, findings, counts, hint? }`（ADR-0090 / D-272：只读检查会进 ZIP 的正式产物，复用 `runExport` 的新鲜度与清单复核，再查成品 HTML 的站内链接与图片引用；`from` 指页面、`target` 指属性原值；`dist/` 缺失给 `precondition` / `dist-missing`；同步直回，不建任务流） |
| `GET` | `/api/preview/:locale/*` | — | 静态文件（`dist/.preview/<locale>/…`，只读；`realpath` 围栏守至 `dist/.preview/` 及对应 `<locale>` 子目录；HTML 响应附 `script-src 'self'; frame-ancestors 'self'; object-src 'none'; connect-src 'none'`，`.svg` 响应附 `default-src 'none'; sandbox`） |
| `GET` | `/api/asset/:id/image` | query `width`：`480` \| `960` \| `1440` \| `2160`（默认 `480`；其它值给 `usage`） | 图片二进制（派生档与旋正/受保护/非直渲回退为 `image/webp`，无旋转无保护普通图回原件时按 `Asset.mime`）。按 `content/assets.json` 的 id 找 `sha256`，读 `assets/public/<sha>/<w>.webp`；缺该档位时取不大于请求宽度的最大档，并严格比对目录 `.psb-digest` 值与 `protectionParamsDigest(protection, rotation)`（开启水印/EXIF 底框或 `rotation !== 0` 时摘要必须精确相等；均未开启时目录不得残留旧 `.psb-digest`）。命中受保护/旋正派生图返回 `cache-control: private, no-cache` 与内容哈希 `ETag`；常规无保护无旋转派生图维持 `cache-control: private, max-age=86400, immutable` 与 `ETag`；`If-None-Match` 命中给 `304`。摘要失配、缺档或原件非浏览器直渲格式（`heic`/`tiff`/`x-*`）时按需经共享并发池实时渲染去重 WebP 回退（附 `private, no-cache`，绝不吐出旧无水印/未旋正缓存或原片）。素材不在 `assets.json`、id 形状不合法或原件缺失给 `precondition` / `not-found`；不接受任何路径参数 |
| `GET` | `/api/import/thumb/:sha` | query 可选 `width`：`128` \| `480` \| `960` \| `1440`（默认 `128`；其它值给 `usage`）；`sha` 必须是本次扫描会话里出现过的 64 位小写十六进制；不接受任何路径参数 | 图片二进制（`image/webp`，默认 128px，灯箱可按需请求最高 1440px；`cache-control: no-store`）。经共享并发池用 `@psb/media` 的 `renderVariants` 渲染到系统临时目录，读入内存后删临时文件；内存 LRU 上限 256 张，扫描会话表上限 5000 条并在切换站点 `POST /api/open` 时清空。未扫描、重新扫描后未命中或 `sha` 形状不符给 `precondition` / `not-found` |
| `GET` | `/api/events` | — | `text/event-stream`（见 §4） |
| `POST` | `/api/import/scan` | `{ directory: string, recursive?: boolean, append?: boolean }` | `{ directory, candidates: ImportCandidate[], total }`（`directory` 必填；`ImportCandidate = { path, fileName, bytes, mime, width, height, sha256, duplicateOf }`；`recursive` 默认 `false`，设为 `true` 时安全递归子目录并跳过符号链接；`append` 默认 `false`，设为 `true` 时向当前扫描会话追加而非替换；已移除 `.avif` 扩展名；只读不写盘） |
| `POST` | `/api/import/apply` | `{ directory, files: string[], createWorks: boolean }` | `{ imported: ImportedAsset[], skipped: { path, reason }[] }`（`ImportedAsset = { assetId, sha256, originalPath, workId }`，`workId` 在 `createWorks=false` 时为 `null`；严格校验文件位于 `directory` 边界内且非符号链接，按格式规范扩展名落盘原件（`.jpg`/`.png`/`.webp`/`.tif`/`.heic` 及 8 种 RAW）、默认标题截断至 ≤20 字素、写 `content/assets.json`、提取基础 EXIF（`location: null`）、可读 `params`（ADR-0094 / D-283）与上下双色柔和氛围色 `ambientColors`（ADR-0104 / D-305）；批次内或提交前失败完整回滚新建原件与派生目录，重导回收站同图自动清理僵尸条目，不自动建作品） |
| `POST` | `/api/assets/rescan-exif` | `{}`（body 可省略；不接受未知键） | `{ scanned, updated, skipped, failed, updatedIds }`（v2 写门控与 `.lock` 内运行（ADR-0094 / D-285）：仅补扫 `exif === null` 或 `exif.readOk === false` 且 `assets/originals/` 原件存在的资产，保留已有 `source: 'manual'` 手填参数、强制 `location: null`；全部无变化时零写盘、零多余 Git 提交；有更新时隔离暂存仅提交 `content/assets.json`） |
| `POST` | `/api/media-protection/reapply` | `{}`（body 可省略；不接受未知键） | `ReapplyProtectionSummary`（v2 写门控与 `.lock` 内运行，按当前 `settings.mediaProtection` 与素材旋转状态重绘 `assets/public/<sha256>/` 受保护派生图，原片 100% 只读不改，ADR-0102） |
| `POST` | `/api/content/assets/batch` | `{ ids: string[], rating?: 0\|1\|2\|3\|4\|5, pickFlag?: 'unflagged'\|'picked'\|'rejected', locationName?: Record<string, string>, text?: Record<string, string> }`（至少一个修改字段，`ids` 非空且全为合法 ULID） | `{ updatedIds: string[] }`（v2 写门控与 `.lock` 内批量更新看片星级、旗标、手填地点与多语言图注，通过 `AssetSchema` 后原子写回 `content/assets.json`；任一 `id` 不存在回 `precondition / not-found`，ADR-0102） |
| `GET` | `/api/content/work/:id` | — | `{ id, frontmatter, body }`（`frontmatter` 是 `Work` 去掉正文的字段，`body` 是 `.md` 的正文；找不到给 `precondition` / `not-found`） |
| `GET` | `/api/timeline` | —（query 一律忽略） | `{ commits: { id, summary, author, date }[] }`（git-service 的只读 `gitLog`，固定最近 30 条、空仓为 `[]`；**不写 Git、不做回滚**；git 不可用给 `env`） |
| `GET` | `/api/content/asset/:id` | — | `{ id, path, mime, width, height, rawWidth, rawHeight, rotation, focalPoint?, ambientColors?, sha256, title, titleLocalized?, importedAt, text, locationName?, exif, params, rating?, pickFlag?, usage }`（`exif.location` 强制 `null`；`rotation` 默认 `0`，`rawWidth`/`rawHeight` 为未手动旋转原宽高，`width`/`height` 为 `effectiveAssetDimensions` 有效宽高；`usage = { singleWorkId: string \| null, singleWorkWithdrawn?: true, seriesWorkIds: string[] }`，由 `works` 反向查：单图优先命中未撤下作品，若仅有已撤下单图则回该 id 并附 `singleWorkWithdrawn: true`，组照仅统计未撤下组照；素材不在 `assets.json` 给 `not-found`） |
| `GET` | `/api/library` | —（query 可选：`?kind=image\|video` 按 `mime` 前缀过滤，`?q=` 按标题与路径末段文件名大小写不敏感匹配，均在服务端过滤） | `{ assets: LibraryAsset[], series: SeriesSummary[] }`（`LibraryAsset = AssetSummary`（含 `rotation`、`rawWidth`/`rawHeight`、有效 `width`/`height`、`focalPoint?`、`ambientColors?`、`locationName?`、`rating?`、`pickFlag?`）加 `usage: { singleWorkId: string \| null, singleWorkWithdrawn?: true, seriesWorkIds: string[] }`，`usage` 与 `/api/content/asset/:id` 同一实现；`series` 是组照作品（`kind='series'`）的 `{ id, memberCount, withdrawn?: true }`，`memberCount` = `members.length`） |
| `POST` | `/api/content/work` | `{ kind: 'single', assetId }` 或 `{ kind: 'series', members: string[], coverAssetId?: string \| null }`（`members` 须非空，服务端自动去重保序） | `{ id }`（服务端生成 ULID 与 `createdAt`，单图 `title` 取素材标题并按 I-03 截断至 ≤20 字素、组照取「未命名组照」、`text` 空、`customFields: []`；单图跨全部在册作品（含 `withdrawn: true`）校验唯一，重复返回 `precondition / single-asset-conflict` + 顶层 `conflictingWorkId`；`series` 的 `coverAssetId` 必须属于 `members`；同锁写 `content/works/<id>.md` 并跨 `site.locales` 为作品分配无冲突 `project.addresses[locale][id]`（基名优先 `work-<id>`，`project.json` 写失败自动回滚作品文件）；**不自动提交 Git**；被引用不存在的 asset 给 `precondition`） |
| `POST` | `/api/content/works/batch-create` | `{ mode: 'single', assetIds: string[] }` 或 `{ mode: 'series', assetIds: string[], title?: string, coverAssetId?: string \| null }`（`assetIds` 非空且全为合法 ULID；显式 `title` 须 trim 后 1–20 字素） | `{ createdIds: string[], skippedAssetIds: string[] }`（v2 写门控与 `.lock` 内批量创建单图作品（跨全部在册单图含 `withdrawn: true` 跳过已占用素材、自动标题截断至 ≤20 字素）或合并为新组照；同锁跨 `site.locales` 分配无冲突 `project.addresses`（基名优先 `work-<id>`），任一作品或 `project.json` 写失败自动回滚全部新建作品文件，ADR-0102） |
| `POST` | `/api/content/work/:id/address` | `{ locale: string, address: string }`（不接受未知键） | `{ id }`（v2 写门控与 `.lock` 内仅改 `project.addresses[locale][id]`，作品文件不动；校验作品存在（`not-found`）、`locale ∈ site.locales`（`usage`）、单段 slug（不含 `/`）且符合 I-02（`checkAddressFormat` ≤60 字素）与首段非保留字（`RESERVED_ADDRESSES`）（`usage`）、同语言下跨全部页面与作品唯一（I-01 → `precondition / duplicate-address`）） |
| `POST` | `/api/content/work/:id/delete` | `{ confirm: true }`（不接受未知键；路径编码穿越给 `404`） | `{ id, trashPath, detached }`（删除 = 把 `content/works/<id>.md` 移入项目根 `.trash/`（ADR-0038 回收区；D-180 实现、载荷收编 ADR-0044）；素材、其它组照与页面引用一律不动；仍被页面引用给 `precondition` 并回 `paths`；`trashPath` 是回收区落点，`detached` 记一并解除的所属合集 id；存在 `.git` 且变动文件受跟踪时执行隔离提交，成功后递增 `revision` 并广播 `state.changed`） |
| `GET` | `/api/content/page/:id` | —（query 可选：`?includeFallbackDigests=0` 或 `false`，省略时默认计算并附带 `fallbackDigests`） | `{ id, frontmatter, body, fallbackDigests? }`（形状同 `work` 那条；合法 v2 板块页默认额外附带只读 `fallbackDigests?: Record<instanceId, Record<inputName, string>>`，与 `compose/resolvePageBlocks` 同源计算 `acknowledgementDigest`；传入 `includeFallbackDigests=0` 或 `false` 时跳过该计算并省略 `fallbackDigests`，由编辑器异步经 `POST /api/content/page/:id/fallback-digests` 补拉；找不到给 `precondition` / `not-found`） |
| `POST` | `/api/content/page/:id/fallback-digests` | `{ layout?: PageLayout, locale?: string }`（只读、不取 `.lock`、不写盘；`locale` 若给出须属于 `site.locales`） | `{ digests: Record<instanceId, Record<inputName, string>> }`（供页面编辑器在未保存草稿改动绑定或参数后实时获取服务端真实 `acknowledgementDigest`；读取失败、非 v2 项目或计算返回 `null` 时返回结构化错误信封 `precondition / invalid-state` 或 `env`，不再静默返回空对象 `{ digests: {} }`） |
| `POST` | `/api/content/page` | `{ kind: 'about' \| 'gallery' \| 'custom' \| 'detail-preset', title: string, address: string, parentId?: string \| null, order?: number, inNavigation?: boolean }` | `{ id }`（服务端生成 ULID——`Page` 无 `createdAt` 字段；`withdrawn: false`、`modules: []`、`intro: { [sourceLocale]: '' }`、`inNavigation` 初值 `false`；地址只写源语言 `project.addresses[sourceLocale][id]`，页面文件与 `project.json` 同锁原子写（中途失败逆序回滚）；完成后递增 `revision` 并广播 `state.changed`；`order` 省略 = 同级最大 +1，显式 `order` 非整数或 `< 0` → `usage` 且同级大于等于给定值者顺延 +1，`parentId` 省略 / `null` = 根；`inNavigation: true` 时同锁追加导航条目 `{ pageId, label: { [sourceLocale]: title }, order: 末尾 }` 并回写本页 `inNavigation`。拒绝：`kind: 'home'` → `usage`；`title` trim 后空或超 20 字素（I-03）→ `usage`；根页含 `/`、地址格式复用 core-schema 的 `checkAddressFormat` 或**首段**命中 `RESERVED_ADDRESSES` → `usage`；同语言地址已被占用（I-01）→ `precondition` / `duplicate-address`；`parentId` 不存在、已撤下或指向 `home`/`detail-preset` → `precondition` / `invalid-parent`；带父页时地址不以「父页同语言地址 + `/`」开头（I-07）→ `usage`；`kind='detail-preset'` 且已存在（I-09）→ `precondition` / `detail-preset-exists`。ADR-0056 / D-195） |
| `POST` | `/api/content/page/:id/duplicate` | —（body 可省略；若给出须为空对象 `{}`，不接受任何键） | `{ id }`（新 ULID；标题、`intro`、`modules` / v2 `layout` 与页面正文原样深拷贝，v2 页同步重映射同页 `bindings` 与顶层 `blockLink` 的 `block-anchor` 目标；`withdrawn: false`；不复制导航——新页 `inNavigation: false`；`parentId` 同原页；`order` 紧随原页（同级 order 大于原页者顺延 +1，中途失败逆序回滚）；完成后递增 `revision` 并广播 `state.changed`；地址对每个「存在该页地址」的语言在最后一段追加 `-2`，仍冲突则 `-3`……，无地址的语言保持无地址，结果超 I-02 的 60 字素 → `precondition` / `invalid-state`（不静默截断）；不修改任何用户文字。找不到原页给 `precondition` / `not-found`；原页 `kind='home'` → `precondition` / `invalid-state`，原页 `kind='detail-preset'` → `precondition` / `detail-preset-exists`（I-09）。ADR-0056 / D-195） |
| `POST` | `/api/content/page/:id/structure` | `{ parentId?: string \| null, order?: number }`（至少一键；出现未知键给 `usage`） | `{ id }`（改父级 / 同级排序，同级重排一次写完并逆序回滚，所有被改写兄弟页一并记入内部写抑制集合；完成后递增 `revision` 并广播 `state.changed`；`parentId` 不存在、已撤下或指向 `home`/`detail-preset`，以及将 `home`/`detail-preset` 挂至任何父页下 → `precondition` / `invalid-parent`，指向自己或后代 → `precondition` / `parent-cycle`，`order` 非整数或 `< 0` → `usage`；本路由不改地址——提级至根页后自身仍含 `/` 或改父级导致子页地址前缀不合法（I-07）时给 `precondition` / `invalid-state` + 顶层 `children: string[]`（不合法页面 id）。ADR-0056 / D-195，12-B S7 实现） |
| `POST` | `/api/content/page/:id/address` | `{ locale: string, address: string }` | `{ id }`（锁内只改 `project.addresses[locale][id]`，页面文件不动；完成后递增 `revision` 并广播 `state.changed`；`locale` 不在 `site.locales` → `usage`；根页含 `/`、格式 / 首段保留字（仅 `home` 页精确 `'index'` 豁免）→ `usage`；**站点入口地址守卫（ADR-0087 / D-244）**：该页在该语言当前持 `index`（当前首页的语言根）→ `precondition` / `entry-address-protected`，零写盘——换绑唯一写入口是 set-home，普通页与已让位地址（`index-2` 系）不受影响；同语言重复（I-01）→ `precondition` / `duplicate-address`；I-07 两向都在锁内判——向上（父页同语言有地址时新地址须以「父页地址 + `/`」开头）不满足 → `usage`，向下（本页同语言子页地址前缀将不合法）→ `precondition` / `invalid-state` + 顶层 `children: string[]`；旧地址 `moved-alias` 存根页语义不变，见 ADR-0048。ADR-0056 / D-195，12-B S7 实现） |
| `POST` | `/api/content/collection` | `{ name, parentId?: string \| null }`（`name` 须 trim 后 1–20 字素） | `{ id }`（服务端生成 ULID、`order` 取同级最大值 +1、`workIds: []`；`parentId` 不存在给 `precondition / not-found`，指向已撤下父合集给 `precondition / invalid-parent`） |
| `POST` | `/api/content/collection/assign` | `{ collectionId, mode: 'single' \| 'series' \| 'works', ids: string[] }` | `{ workIds }`（v2 站点。照片按选择顺序建立或复用未撤下作品（若目标资产已归属已撤下单图则拒建并返回 `single-asset-conflict` + `conflictingWorkId`），也可传已有未撤下作品 ID。已有地址保留，各语言为缺址作品补地址（基名优先 `work-<id>`）。锁内保存，重复归类合并相同成员，已撤下的合集或作品不可选。） |
| `POST` | `/api/content/collection/remove` | `{ collectionId: string, workIds: string[] }`（`collectionId` 与 `workIds` 均须为合法 ULID 且非空） | `{ collectionId, removedIds, memberCount }`（v2 写门控与 `.lock` 内将选中作品移出指定未撤下合集；合集不存在或已撤下给 `precondition / not-found`，作品文件本身原地不动，ADR-0102） |
| `POST` | `/api/content/collection/:id/delete` | `{ confirm: true }`（不接受未知键；路径编码穿越给 `404`） | `{ id, trashPath, detached }`（删除 = 该条从 `collections.json` 移除、单实体快照落项目根 `.trash/`（D-180 实现、载荷收编 ADR-0044）；有子合集给 `precondition` 并回 `children`；`trashPath` 是回收区快照落点，`detached` 记脱管成员 id，`workIds` 里的作品原地不动；存在 `.git` 时执行隔离提交，成功后递增 `revision` 并广播 `state.changed`） |
| `POST` | `/api/content/page/:id/delete` | `{ confirm: true }`（不接受未知键；路径编码穿越给 `404`） | `{ id, trashPath, detached }`（删除 = 把 `content/pages/<id>.md` 移入项目根 `.trash/`（ADR-0038 回收区；走 `project-io` 的 `movePageToTrash`，与 CLI 同一写路径，ADR-0043 / D-182）；存在 `.git` 且变动文件受跟踪时执行隔离提交（提交失败且未更新 HEAD 时回滚磁盘快照），成功后递增 `revision` 并广播 `state.changed`；指向该页的导航条目同步移除（I-10），牵连清单（导航槽位；**子页 id 分量自 ADR-0056 / D-195 起恒为空**——有子页的删除被拒，字段保留兼容）记入 `detached`；**有子页拒绝**：目标页存在 `parentId` 指向它的页面时给 `precondition` / `has-children` + 信封顶层 `children: string[]`（ADR-0056 / D-195；守卫在锁内、移入回收区之前）；`project.addresses` 条目保留；没有「被引用先拒绝」前置（catalog 失效目标交既有检查在下次 `check` 报告）；**首页（`kind: 'home'`）禁止删除**：给 `precondition` / `home-protected`（ADR-0044 / D-183；界面首页同样不提供删除入口并保留兜底拦截）；找不到给 `precondition` / `not-found`，盘面或 `project.json` 读不了写不动、回收区清单损坏给 `env`） |
| `POST` | `/api/content/page/:id/set-home` | `{ confirm: true }`（缺失或非真给 `usage`，零写盘；不接受其他键） | `{ id, previousHomeId: string \| null }`（把目标普通页接任为首页，完成后递增 `revision` 并广播 `state.changed`；语义与守卫面以 ADR-0086 / D-242 为准：版本门先于一切，仅严格合法 v2 放行；目标页须存在（`precondition` / `not-found`）、`kind ∈ {about, gallery, custom}`——已是首页或 `detail-preset` 给 `precondition` / `invalid-state`；`withdrawn: true` 拒绝；`parentId !== null` 或有子页（I-07 两向）给 `precondition` / `invalid-state`；现有首页多于一张（直接改文件造成的脏盘面）或原首页带子页给 `precondition` / `invalid-state` + 信封顶层 `children: string[]`（原首页子页 id）；站点入口语言集合为空给 `precondition` / `invalid-state`；新首页候选 `index` 与该语言页面+作品同池任一实体冲突给 `precondition` / `invalid-state`（根地址不可顺延），原首页让位候选 `index-2` 起同池顺延不因占用拒绝、仅超 I-02 60 字素给 `invalid-state`；**板块兼容预校验（ADR-0087 / D-243）**：按站点样式族 block manifest 的 `pageKinds`（与构建链同判据）校验目标页已挂板块在新 kind `'home'` 下、原首页已挂板块在新 kind `'custom'` 下可渲染，任一不兼容 → `precondition` / `invalid-state` + 信封顶层 `incompatible: { pageId, blocks: string[] }[]` 逐页指名、零写盘；家族目录加载失败按既有 env 信封透传，`site.styleFamily` 在目录中找不到或板块实例无声明一律按不兼容拒绝；全部通过前零写盘，通过后锁内按序原子写目标页文件、原首页文件、`project.json`——任一步失败按原字节恢复已写文件，不留双首页/无首页/半切换；导航、标题、简介、正文、排序、父子关系不动；成功回执 `previousHomeId` 为被接替的原首页 id（无原首页的老候选站为 `null`）） |
| `GET` | `/api/templates` | —（query 一律忽略） | `{ presets: { templateId, name: Localized, contractVersion, slots: { name, accepts }[], source: 'builtin' \| 'project' }[], current: string }`（**全部有效**的内置与项目模板合并清单：同 id 项目模板覆盖内置（`source: 'project'`），逐目录按 `template-contract.md` §11 校验，加载失败的目录跳过——缺失由 CHK-10 在检查里报，清单路由不拦。兼容性语义归 `template-contract.md` §10，本路由只列清单；ADR-0031 / D-163） |
| `POST` | `/api/templates/duplicate` | `{ from: string, to: string }`（两者匹配 `[a-z0-9-]+`） | `{ templateId, source: 'project', shadowsBuiltin }`（把**内置**模板整目录复制成 `<project>/templates/<to>`；`from` 只认内置、必须是内置根内的真实目录（不跟随符号链接）；`to` 与现有内置同名时允许（`shadowsBuiltin: true`，运行时用户目录整目录覆盖内置），项目里已存在同 id 目录 → `precondition` / `target-not-empty`；取 `.lock`，临时目录 + `loadTemplate` 校验 + 原子 `rename`，失败清理临时目录；源不存在 → `precondition` / `not-found`，校验失败 → `precondition` / `invalid-state` + 顶层 `diagnostics`。不从项目模板复制、不从任意目录导入；ADR-0031 / D-163） |
| `POST` | `/api/template` | `{ preset: string }`（匹配 `[a-z0-9-]+`） | `{ preset }`（换版式：服务端加载当前与新模板 bundle，用 `templates` 的 `checkSwapCompatibility(current, next, used)` 校验，`used` 从项目页面 kind 与内容模块类型汇总；通过则经 `.lock` 原子写 `project.json` 的 `site.preset`。**不自动构建**——换版后由用户决定何时重建。未知 preset → `precondition` / `not-found` + 顶层 `diagnostics`（模板加载诊断原样）；不兼容 → `precondition` / `incompatible` + `diagnostics`；当前模板本身加载失败 → `precondition` / `invalid-state` + `diagnostics`） |

`POST /api/save` 的 `patch` 对 `kind='work'` 与 `kind='page'` 都额外允许一个 `body: string` 键：`body` 写正文，其余键按顶层字段替换——正文不是 frontmatter 字段，不能混进 `Write` 之外的缓存。（`kind='page'` 的 `body` 特权由 ADR-0026 §3 第 4 项于 2026-10-19 拍板开放。）

### W16 S6 只读生产目录（ADR-0073 / D-222）

以下路由沿用本机 token 与 `{ ok, value }` 信封，GET 专用、无 query、不取写锁、不落盘、不触发构建。族仅来自宿主显式注入的生产资源根；族和块声明均须 approved，目录项通过注册与摘要/资源复核。页面 kind 由 UI 按已返回声明过滤；无 approved 族时 `families` 为 `[]`。

| 方法 | 路径 | 参数 | `value` |
| --- | --- | --- | --- |
| `GET` | `/api/blocks` | — | `{ families: { id, version, digest, blocks: { blockId, version, digest, manifest: BlockManifest, thumbSizes?: Record<string, { dark?: { width, height }, light?: { width, height } }> }[] }[] }`；只返回生产获准的板块声明与按需从缩略图文件头（30 字节、`mtimeMs:size` 缓存）读取的自然宽高 `thumbSizes`，参数/输入 schema 直接复用 `BlockManifest`（ADR-0107 / D-308）。 |
| `GET` | `/api/compositions` | — | `{ families: { id, version, digest, compositions: { compositionId, version, digest, recipe: PageComposition }[] }[] }`；只返回生产获准且校验通过的组合配方，recipe 复用 `PageComposition`，供安装到同一 `PageDraft`。 |
| `GET` | `/api/site-templates` | — | `{ templates: SiteTemplateCatalogEntry[] }`；只读返回 5 套官方整站起始模板配方摘要（含 `id`、`category`、`name`、`description`、`styleFamilyId`、`defaultTheme`、`pageCount` 与每页 `pages: [{ kind, title, blockIds }]`），无需先打开项目即可读取（ADR-0107 / D-308）。 |

### 板块缩略图与实时预览只读通道（ADR-0099 / D-300、ADR-0100 / D-301、ADR-0107 / D-308）

以下五条路由为**纯只读、零写盘、不取 `.lock`** 通道，支持在桌面 `desktop-token`（`x-psb-token`）与自托管 `server-session`（`psb_session` Cookie）双模式下统一鉴权，且 `origin=official` 或 `source=sample` 时无需打开或修改用户当前项目即可服务：

| 方法 | 路径 | Query / 参数约束 | 成功载荷与安全边界 |
| --- | --- | --- | --- |
| `GET` | `/api/blocks/thumb/:familyId/:blockId/:version` | `familyId`/`blockId` 须匹配 `BlockSlugSchema`，`version` 须匹配 `ExactVersionSchema`；可选 `?variant=<BlockSlug>`（缺省回退 `variants[0]?.id`）、`?tone=dark\|light`（默认 `dark`）、`?origin=official\|project`（默认 `official`） | 返回 `image/webp` 二进制，附 `ETag` 与 `Cache-Control: private, max-age=86400`（命中 `If-None-Match` 返回 `304`）。`origin=official` 仅从宿主注入的 `productionStyleFamilyRoots` 解析，`origin=project` 仅从当前已打开项目的 `<project>/blocks/<blockId>/<version>/` 解析，均经 `realpath` 严防路径逃逸；`variant` 非法返回 `400 usage`，显式指定未知变体返回 `404`（不静默回退默认图）；按 `variant.preview.{thumbnailDark\|thumbnailLight,thumbnail}` → `variants/<variantId>/thumb-{dark,light}.webp` → 块级 `preview` → 根级默认文件名依次解析，无图返回 `404`。桌面 Token 模式下经鉴权 `fetch` + ObjectURL 加载（且桌面壳 `installPreviewToken` 同时覆盖 `/api/blocks/thumb*` 与 `/api/blocks/preview*`）。 |
| `GET` | `/api/blocks/preview/:familyId/:blockId/:version` | `familyId`/`blockId`/`version` 校验同上；可选 `?variant=<BlockSlug>`（`origin=official` 与 `origin=project` 省略时均默认首变体 `variants[0]?.id`）、`?tone=dark\|light`（默认 `dark`，映射 `darkroom`/`paper` 配色）、`?locale=zh-CN\|zh-TW\|en\|ja`（默认 `zh-CN`）、`?buttonKit=<SiteButtonKitId>`（默认 `minimal-rail`）、`?origin=official\|project`（默认 `official`）、`?source=sample\|site`（默认 `sample`，非法值返回 `400 usage`） | 返回 `text/html; charset=utf-8`（`Cache-Control: no-store`）。服务端在内存中用内置本地样片包（`apps/studio/src/server/preview-samples/`，零外网请求）或当 `source=site` 时只读叠加当前已打开 v2 项目的作品/集合/公开图资源（缺图/无项目时回退样片包防空框），调用 `renderBlockPage({ purpose: 'review', runtimeVendors, ... })` 生成独立可交互 HTML（保持严格 `script-src 'self'`、零 `'unsafe-inline'` CSP），并将关联静态子资源登记至有界内存 LRU 供 `/api/blocks/preview-asset/:hash` 读取。桌面模式下由 Vite 开发反代与 Electron 壳对同源 `/api/blocks/preview*`（及 `/api/blocks/thumb*`）注入 `x-psb-token`（与 `/api/preview/*` 一致）；自托管模式沿用 `psb_session` Cookie。找不到板块或变体返回 `404`；渲染失败（`!rendered.ok`）返回 `422` 结构化错误信封。 |
| `GET` | `/api/blocks/preview-composition/:familyId/:compositionId` | `familyId` 须匹配 `BlockSlugSchema`，`compositionId` 校验配方标识；可选 `?tone=dark\|light`、`?locale=...`、`?buttonKit=...`、`?source=sample\|site`（非法 `source` 返回 `400 usage`） | 解析官方已获准配方或当前打开 v2 项目的用户自定义配方（`compositions/<id>.json`），将配方内全部板块条目在内存中装配为完整 `PageV2` 预览页并加载族字体、增强脚本与 `runtimeVendors`，返回 `text/html; charset=utf-8`（`Cache-Control: no-store`，严格同源 CSP），所有子资源登记到 `/api/blocks/preview-asset/:hash` LRU。不存在返回 `404`。 |
| `GET` | `/api/blocks/preview-starter/:templateId` | `templateId` 为 5 套官方整站起始模板之一；可选 `?tone=dark\|light`、`?locale=...`、`?source=sample\|site`（非法 `source` 返回 `400 usage`） | 基于 `SITE_TEMPLATE_RECIPES` 在内存中生成首页（支持按 `?tone` 切换深浅基底配色与 `source=sample\|site` 数据绑定），调用 `renderBlockPage({ purpose: 'review', runtimeVendors })` 输出完整多板块可交互首页 HTML（`Cache-Control: no-store`，严格同源 CSP），未知模板返回 `404`。 |
| `GET` | `/api/blocks/preview-asset/:hash` | `:hash` 严格匹配白名单 `^[a-f0-9][a-f0-9_-]*\.(?:css\|mjs\|js\|webp\|woff2\|jpeg\|jpg\|avif)$`，严禁路径分隔符与 `..` | 按内容哈希从预览内存 LRU 只读返回子资源（CSS、增强/转场 `.mjs`、本地样片或站点只读照片资源、字体 `.woff2` 与按需 `three.min.js`），附精确 `Content-Type` 与 `Cache-Control: private, max-age=3600, immutable`；未命中或格式非法返回 `404`。鉴权方式与 `/api/blocks/preview/*` 完全一致。 |

### W16 S6 编辑、配方与升级（ADR-0075～0077 / D-224～D-226）

- v2 状态读取与页面创建、复制、结构、地址、删除按真实项目版本分派。新建页是空 layout；复制重建实例 ID，只重映射本页 block-anchor。保存继续使用现有 POST /api/save：v2 patch 只允许 layout，不回混 modules/layoutId，锁内复用 S4 校验。关系/发布问题允许草稿保存，原检查链继续报告；保存/资源结构错误拒写。
- GET /api/compositions 除已准入官方配方，还合并当前已准入族的项目内用户配方；逐项校验板块、变体（允许省略 `paramsSchema`，此时仅允许空参数）、kind、参数与输入槽（校验 `slot.required` 及必填非上下文槽）。无已准入族时仍为空。损坏用户配方在 `GET /api/compositions` 返回既有失败通道，不隐式忽略；`GET /api/blocks` 隔离损坏用户配方，确保板块库正常读取。

| 方法 | 路径 | 参数 | value |
| --- | --- | --- | --- |
| POST | /api/compositions | { pageId: ULID, name: string, layout: PageLayout }，名称 trim 后非空 | { id: ULID }；经 `serializeWrite` 与 block-project 锁内校验候选页（含 `runtimeVendorRoots`）后写用户配方，并调用写抑制通知与 `bumpRevision()`；绑定实体引用转声明槽位，system legacy 拒绝。 |
| POST | /api/site/style-swap | `{ mode: 'theme-only', theme }` \| `{ mode: 'remap-blocks', targetFamilyId, theme? }` \| `{ mode: 'rebuild-starter', starterTemplateId }` | 经 `serializeWrite` 与 v2 `block-project` 锁内三档渐进换装，写入 `.studio/last-style-swap.json` 原样文本快照（不复制照片，含显式 `collectionsExisted`；读取 `content/collections.json` 遇非 `ENOENT` 错误直接中止）并原子提交改动；`remap-blocks` 评估全部变体与 `contentRequirements` 并防止 `rich`→纯文本、`works`↔`collection` 及嵌套交互 `blockLink` 冲突；`rebuild-starter` 在全部现有合集已撤下时剥离悬空骨架合集绑定、按 `contentRequirements` 裁剪 `workIds` 并预校验新建页，保留 `POST /api/save` (`kind: 'project'`) 对 `site.styleFamily` 的只读守卫（ADR-0107 / D-308）。 |
| GET | /api/site/style-swap/snapshot | — | 只读返回 `{ available: false }` 或 `{ available: true, snapshotId, createdAt, mode, fromFamilyId, toFamilyId, starterTemplateId }`。 |
| POST | /api/site/style-swap/restore | `{ confirm: true }` | 经 `serializeWrite` 与 v2 `block-project` 锁内按 `.studio/last-style-swap.json` 原样恢复 `project.json`、`collections.json`（仅在 `collectionsExisted === false` 时允许删除现有 `collections.json`）与全部 `content/pages/*.md`，移除换装后新建页面并在完成后清理快照。 |

以上 POST 均要求 application/json；写入沿用项目锁，刷新不自动解锁。宿主显式注入生产资源根与 previewBasePath='/api/preview'；预览按语言挂载同一 SSR 的真实产物，生产 basePath 与源文件不变。UI 只在自有最新构建 task.done + preview.ready 后更新 buildId，一在途加一次最新待构。

## 4. SSE 事件

每条 `data:` 是一个 JSON，`event:` 按类型；客户端按 `type` 字段也能分辨。

| type | 载荷 | 何时 |
| --- | --- | --- |
| `task.progress` | `{ taskId, phase: string, done: number, total: number }` | 构建/检查的阶段性进度 |
| `task.done` | `{ taskId, ok: boolean, artifacts?: string[], errorKind?: string, diagnostics?: unknown[], reason?: string, stderrTail?: string, lock?: unknown }` | 任务结束（失败时保留结构化错误细节） |
| `preview.ready` | `{ buildId, locales: string[] }` | `dist/.preview/` 更新完成，界面可换 `?v=` 刷新 iframe |
| `file.changed` | `{ path: string }` | 外部编辑器改了项目文件（防抖后发） |
| `assets.variants_ready` | `{ assetIds: string[] }` | 后台派生补齐完成对应素材的高清派生档，通知前端失效降级 480px 灯箱缓存 |
| `state.changed` | `{ reason: string, id?: string, path?: string, commit?: string }` | 原片回收站变更或 Git 正向还原完成后触发界面刷新 |
| `session.locked` | `{ sessionId: string, clientName?: string, startedAt: string, task?: string }` | 外部 AI 会话取得协作写锁 |
| `session.released` | `{ sessionId: string, releasedAt: string, proposalId?: string }` | 外部 AI 会话释放协作写锁 |
| `proposal.created` | `{ proposalId: string, title: string, itemCount: number }` | AI 创建新待审视觉提案 |
| `proposal.resolved` | `{ proposalId: string, status: 'applied' \| 'partially-applied' \| 'discarded' }` | 用户采纳或丢弃提案 |

## 5. 约定

- 预览路由是**只读**的，不允许写；`dist/.preview/` 由构建写入。
- 图片通道（`/api/asset/:id/image` 与 `/api/import/thumb/:sha`）也是**只读**的：只认 `assets.json` 的 id 与扫描会话的 sha，不接受路径；令牌仍走 `x-psb-token`，界面用 `apps/studio/src/ui/data/images.ts` 取 Blob 后转 object URL，不把令牌放进 URL。
- `POST /api/save` 必须走项目 `.lock`（一次命令一把锁，ADR-0019 / D-091）。当 `kind === 'project'` 时，v2 项目支持：合并更新 `site.name`（trim 后非空）、`site.author`、`site.basePath`、`site.theme`（ADR-0095 / D-286：仅对受控五字段对象执行浅合并并按 `ProjectV2Schema` 校验），以及经 ADR-0117 / R2-B 解锁并校验的 `site.sourceLocale`、`site.locales`（非空、无重复且必含 `sourceLocale`）与 `site.footer`（详见 §8.3），以及经 ADR-0122 / D-324 新增的可选 `site.footerLinks`（最多 12 条安全外链与可选离线警徽图标，清洗空白译文且空数组归一化移除该键）；若传入 `addresses`，严格校验结构形状（畸形返回 `schema`）、`entry-address-protected`、重复地址（I-01）、格式（I-02）、首段保留字（仅 `home` 页精确 `'index'` 豁免）、根页禁 `/` 与父子前缀（I-07）；`styleFamily` 与 `favicon` 维持只读保护，尝试改写返回 `precondition` / `invalid-state`（ADR-0093 / D-279）；同时在 `settings`（或顶层便捷键 `defaultLightbox` / `localeSwitcher`）支持更新 `params`（非对象返回 `schema`）、`mediaProtection`（ADR-0102）、`defaultLightbox`（布尔值，ADR-0104 / D-305）与 `localeSwitcher`（四态枚举 `'header-dropdown' | 'header-inline' | 'footer' | 'hidden'`，传 `null`/`undefined` 删除字段，ADR-0105 / D-306）。当 `kind === 'work'` 时，完整支持 `titleLocalized`（可选多语言标题）、组照 `SeriesWork` 的 `members` 顺序重排、`coverAssetId`（成员 ID 或 `null` 跟随首张）、`sceneNotes` 与 `sceneNotesLocalized` 原子持久化；`kind === 'collection'` 支持 `nameLocalized`；`kind === 'page'` 支持 `titleLocalized`，并禁止对 `kind === 'home'` 写入 `withdrawn: true`、禁止无校验修改 `parentId`/`order`（拦截自环、祖先成环、非法父页、负数顺序与破坏 I-07）。当 `kind === 'asset'` 时，仅在合法 v2 项目锁内开放受控补丁键 `title` / `titleLocalized` / `text` / `locationName` / 手工 `params`（`source: 'manual'`，强制保留原 `source: 'exif'` 参数）/ `rating` / `pickFlag`（ADR-0102）/ `rotation`（`0 \| 90 \| 180 \| 270`，或 `null` 复位 `0`）/ `focalPoint`（`{ x, y }` 或 `null` 清除恢复默认居中，ADR-0104 / D-305），传入未知或技术保护字段按 `usage` 拒写、零落盘，v1 项目按 `precondition / invalid-state` 拒写；当 `rotation` 发生变更时，同步重新提取旋正后方向的 `ambientColors` 并立即重绘该单张素材的 `assets/public/<sha256>/` 派生图与 `.psb-digest` 侧车，通过 `AssetSchema` 后原子写回 `content/assets.json`；绝不读写或暴露 GPS 经纬度。
- 导航（`Project.navigation`）的唯一编辑写入口是 `POST /api/save` 的 project 补丁（整表替换）；页面创建路由在 `inNavigation: true` 时同锁追加条目、页面删除照旧同步移除条目（I-10），都复用同一锁语义。`Page.inNavigation` 是同步写回的镜像，不是第二真相（ADR-0057 / D-196）。
- 不许在服务层拼诊断文案：界面拿 `{ code, params }`，翻译在 `apps/studio`。
- 首页角色由 `Page.kind === 'home'` 承载（ADR-0086 / D-241～D-242），`POST /api/content/page/:id/set-home` 是唯一换绑写入口；建页白名单不含 home，init 默认骨架是另一条产品路径，两者之外没有别的途径把页面写成或改成首页。改址路由对「该页该语言现持 `index`」的站点入口地址拒绝改走（ADR-0087 / D-244，`entry-address-protected`），保留字校验不放宽——「唯一换绑写入口」由此在写面闭合。
- `GET /api/content/page/:id` 支持可选查询参数 `?includeFallbackDigests=0`（与 `false` 等价）：默认省略该参数时，合法 v2 板块页会同步计算并返回只读 `fallbackDigests`（保持既有契约与外部调用兼容）；页面编辑器首屏读取时传入 `?includeFallbackDigests=0` 跳过 `fallbackDigests` 计算并省略该字段以加速进入可编辑状态，随后再按需经 `POST /api/content/page/:id/fallback-digests` 异步补拉。
- 新增路由必须先改本文，再写实现——否则 C 树的 mock 会与 B 树漂移。

## 6. 个人自托管单人服务器后台模式增补（ADR-0097 / D-292）

在保持 §1 桌面模式（`runtimeMode: 'desktop'`、`authMode: 'desktop-token'`）零变化的前提下，新增 `runtimeMode: 'server'` 与 `authMode: 'server-session'` 支持（锁定同域 `/admin/` 入口 + 首次网页引导设密 + 保留最近 3 版 & 单张上限 100 MiB）：

### 6.1 运行模式、入口前缀与会话门卫

- **服务配置选项（`StudioServerOptions`）**：扩展可选字段 `runtimeMode?: 'desktop' | 'server'`、`authMode?: 'desktop-token' | 'server-session'`、`adminOrigin?: string`、`uiBasePrefix?: string`（默认 `/admin/`）、`webRoot?: string`、`keepReleases?: number`（默认 `3`）、`maxUploadFileBytes?: number`（默认 `104857600` 即 `100 MiB`）、`maxStorageBytes?: number`、`maxRestoreArchiveBytes?: number`（默认 `536870912` 即 `512 MiB`）、`maxRestoreExtractedBytes?: number`（默认 `2147483648` 即 `2 GiB`）、`setupCode?: string`。
- **空目录冷启动探测**：在 `runtimeMode === 'server'` 下，若 `PSB_PROJECT_ROOT` 尚不存在、为空目录或仅含 `.studio/`（尚未建站），服务端允许正常启动并将 `service.root` 保持 `null`（`/api/auth/status` 返回 `projectInitialized: false`），等待站长在浏览器 `/admin/` 引导建站或上传 `.tar.gz` 备份包恢复；若目录指向普通文件或非空杂乱目录（非合法项目且存在 `.studio/` 以外的条目），仍明确拒绝启动并退出。
- **同域路径与代理**：Node 进程仍绑定 `127.0.0.1`（或容器私有桥接），由 Nginx/Caddy 负责 HTTPS 终结与将 `/` 指向 `PSB_WEB_ROOT/current`，同时将 `location ^~ /admin/` 与 `location ^~ /api/` 透传至 Studio 服务；启动即钉死单一 `PSB_PROJECT_ROOT`。
- **会话与来源校验（`server-session`）**：除 `/api/health`、`GET /api/auth/status`、`POST /api/auth/setup`、`POST /api/auth/login` 豁免白名单外，其余 `/api/*`（含 `/api/preview/*`、`/api/events`、`/api/asset/*`）均校验 `HttpOnly; SameSite=Lax; Path=/api`（公网 HTTPS 附 `Secure`）签名 Cookie `psb_session`，缺失或已吊销返回 `401 { ok: false, errorKind: 'precondition', reason: 'session' }`；出现 `Sec-Fetch-Site` 且不为 `same-origin`/`none`（含 `cross-site` 与 `same-site`），或 `Origin` 不在 `PSB_ADMIN_ORIGIN` 白名单，均返回 `403 { ok: false, errorKind: 'precondition', reason: 'origin' }`。

### 6.2 自托管新增 HTTP 路由

| 方法 | 路径 | 请求 | 成功载荷 / 语义 |
| --- | --- | --- | --- |
| `GET` | `/api/auth/status` | — | `{ runtimeMode, authMode, initialized, projectInitialized?, projectCorrupt?, authenticated, setupCodeRequired, lockRetryAfterSec? }`（`runtimeMode === 'server'` 时附带 `projectInitialized: boolean`，当钉死根目录含损坏站点时额外附带 `projectCorrupt: true`，桌面模式省略以保持既有契约） |
| `POST` | `/api/auth/setup` | `{ password: string, setupCode?: string, siteInit?: { name, author?, siteTemplate? } }` | `{ authenticated: true }`（仅 `.studio/auth.json` 未初始化且未预设口令哈希时一次性有效；若携带 `siteInit`，在写 `.studio/auth.json` 之前先于隔离 staging 执行 `runInit` 原子建站并提交 Git 首提交，失败则不写入口令凭证；成功后签发 Cookie，已初始化后永久拒绝） |
| `POST` | `/api/auth/login` | `{ password: string }` | `{ authenticated: true }`（校验可信 `X-Real-IP`：单 IP 连续失败 `5` 次或全局连续失败 `15` 次均锁定 `15` 分钟，触发限流返回 `lockRetryAfterSec`；比对使用 `crypto.timingSafeEqual`） |
| `POST` | `/api/auth/logout` | `{}` | `{ authenticated: false }`（立即吊销服务端会话并下发 `Max-Age=0` 清除 `psb_session`） |
| `POST` | `/api/auth/change-password` | `{ currentPassword: string, newPassword: string }` | `{ changed: true, authenticated: true }`（仅 `runtimeMode === 'server'` 且已登录会话可调用；经 `scryptSync` + `timingSafeEqual` 校验旧口令、轮换 `sessionSecretHex`、写入 `auth.json`（`0600`）、吊销其余全部会话并重签当前 `psb_session` Cookie） |
| `POST` | `/api/server/init-site` | `{ name: string, author?: string, siteTemplate?: string }` | `{ root, siteName, siteTemplate, createdCount }`（已登录后在空目录或仅含 `.studio/` 的目录下用官方搭配建站并自动 `open`；`siteTemplate` 白名单含 6 套官方整站搭配与 `blank`；目录已含站点回 `project-already-initialized`，非空杂乱回 `target-not-empty`） |
| `POST` | `/api/upload/init` | `{ fileName, bytes, mime, totalChunks, chunkSize, sha256? }` | `{ status?: 'ready', uploadId, chunkSize, maxConcurrency }` 或 `{ status: 'duplicate', existingAssetId }`（校验允许扩展名/MIME：`.jpg`/`.jpeg`/`.png`/`.webp`/`.tif`/`.tiff`/`.heic`/`.heif` 及 `.dng`/`.cr2`/`.cr3`/`.nef`/`.arw`/`.raf`/`.orf`/`.rw2`，默认单文件上限 `100 MiB`、存储配额与空间余量，创建 `.studio/uploads/<uploadId>/meta.json`） |
| `PUT` | `/api/upload/:uploadId/chunk/:index` | 二进制分片流（`application/octet-stream`） | `{ index, bytes }`（经独立四重 CSRF 守卫 `respondBinaryChunkWrite`：`PUT` 非简单方法 + `Sec-Fetch-Site` 为 `same-origin`/`none` + `Origin` 严格匹配 `PSB_ADMIN_ORIGIN` + 有效会话与活跃 `uploadId`；流式写盘，严禁整图入内存） |
| `POST` | `/api/upload/:uploadId/commit` | `{ createWorks?: boolean }` | `{ assetId, sha256, originalPath, workId, duplicate: boolean }`（`workId: string \| null`；`duplicate` 区分本次新入库与重复跳过；跨会话串行提交并在 `.lock` 内有限等待，核验全部分片与 `sha256`，经 `@psb/media` 真解码/提取合法内嵌预览校验、`exifr` 提取（无 GPS 经纬度）及 `ambientColors` 提取后入库并触发受控后台派生补齐；遇到瞬时 `locked` 保留分片目录供重试，成功或终态失败立即清理） |
| `DELETE` | `/api/upload/:uploadId` | — | `{ uploadId, cancelled: boolean }`（仅 `server` 模式开放且受会话与同源校验保护；若该会话正在提交或写入分片返回 `precondition / upload-commit-in-progress`，否则安全清理临时分片目录；会话不存在时幂等返回 `cancelled: false`） |
| `POST` | `/api/publish/rollback` | `{ targetPublishId?: string }` | `{ publishId, previousPublishId, rolledBackAt, retainedReleases }`（`previousPublishId: string \| null`、`retainedReleases: string[]`；原子切换 `PSB_WEB_ROOT/current` 至保留的最近 `K` 版历史之一，默认 `K=3`） |
| `GET` | `/api/publish/releases` | — | `{ configured: boolean, currentPublishId: string \| null, releases: { publishId, publishedAt, locales, primaryLocale }[] }`（仅 `runtimeMode === 'server'` 开放；桌面模式返回 404；只读返回 `PSB_WEB_ROOT/releases.json` 保留的最近 `K` 版列表，默认 `K=3`） |
| `POST` | `/api/backup/archive` | `{ includeGit?: boolean }` | 流式下载 `.tar.gz`（`Content-Disposition: attachment; filename="psb-project-backup-<stamp>.tar.gz"`，元信息投影 `BackupArchivePayload = { fileName, bytes, createdAt }`；包含完整项目目录 `project.json`、`content/`、`assets/originals/`、`.git/`、`blocks/`；与仅打包 `dist/` 的 `POST /api/export` 严格区分） |
| `POST` | `/api/backup/restore/init` | `{ fileName, bytes, totalChunks, chunkSize, sha256?, confirmReplace? }` | `{ restoreId, chunkSize, maxConcurrency }`（校验压缩包上限、磁盘可用空间与既有项目覆盖确认门 `confirm-replace-required`，于 `.studio/restore-uploads/<restoreId>/` 建分片会话） |
| `PUT` | `/api/backup/restore/:restoreId/chunk/:index` | 二进制分片流（`application/octet-stream`） | `{ index, bytes }`（同走 `respondBinaryChunkWrite` 四重 CSRF 守卫，4 MiB 默认分片可安全穿过 Nginx `client_max_body_size 16m` 限制） |
| `POST` | `/api/backup/restore/:restoreId/commit` | `{ confirmReplace?: boolean }` | `{ siteName, restoredFiles, gitRestored, initializedGit, restoredAt }`（校验全部分片与 `sha256`，流式 `gunzip` + 纯 JS POSIX/PAX/GNU-LongName ustar 解析；拒绝符号链接/硬链接/设备节点/路径穿越、仅放行白名单顶层条目并严禁触碰 `.studio/` 与 `.lock`、防压缩炸弹，校验归档内为合法 v2 项目后再于 `.lock` 内原子替换并保留 `.studio/auth.json` 与当前登录会话；若归档不含 `.git/` 则自动补写默认 `.gitignore`/`.gitattributes` 并新建 Git 首提交，同时在后台补全缺失的派生图） |
| `DELETE` | `/api/backup/restore/:restoreId` | — | `{ restoreId, cancelled: boolean }`（仅 `server` 模式开放且受会话与同源校验保护；立即取消未提交的备份恢复分片会话并清理 `.studio/restore-uploads/<restoreId>/` 释放共享配额；正在提交或写入分片时返回 `precondition / restore-commit-in-progress`，会话不存在时返回 `cancelled: false`） |

### 6.3 `server` 模式下显式禁用的桌面专属路由

在 `runtimeMode === 'server'` 时，以下仅属于本机桌面的路由在鉴权通过后、业务分发前明确拦截（返回 `403 { ok: false, errorKind: 'precondition', reason: 'desktop-only' }` 或 `404`）：

1. `POST /api/open`
2. `POST /api/migration/*`（`plan` / `apply` / `inspect` / `recover`）
3. `POST /api/import/scan`
4. `POST /api/import/apply`
5. `GET /api/import/thumb/:sha`
6. `POST /api/mcp/apply`
7. `POST /api/export` 与 `POST /api/check-export`（仅本机导出至宿主目录；自托管模式请使用 `POST /api/backup/archive`）
8. `GET / POST /api/deploy/*`（第 2 期桌面端多平台一键同步接口，见 §7）

### 6.4 HEIC 与相机 RAW 轻量上传及预览约定（ADR-0098 / D-295～D-296）

- 桌面扫描导入、自托管 3 步断点分片上传与前端文件选择框同步放行 `HEIC`（`.heic`/`.heif` → `image/heic`）与 8 种相机 `RAW`（`.dng`/`.cr2`/`.cr3`/`.nef`/`.arw`/`.raf`/`.orf`/`.rw2` → `image/x-*`），同时在 `/api/asset/:id/image` 缺少派生图且原件 `mime` 为浏览器不可直渲格式（`image/heic`、`image/tiff`、`image/x-*`）时按需生成临时 WebP 回退返回，确保缩略图与详情大图可读。

### 6.5 远程 MCP 端点与令牌治理路由（ADR-0108 / ADR-0115 / D-316）

仅在 `runtimeMode === 'server'` 开放（桌面模式一律 `403`）；`POST /api/mcp` 仅接受独立 `Authorization: Bearer psb_mcp_<32-hex>`（绝不复用浏览器 `psb_session` Cookie），传输标识校准为 `http-json-rpc`：

| 方法 | 路径 | 鉴权 | 语义与安全约束 |
| --- | --- | --- | --- |
| `POST` | `/api/mcp` | Bearer 令牌 | 无状态 HTTP JSON-RPC 2.0；按可信来源 IP 15 分钟内 5 次认证失败锁定 15 分钟（`429` + `Retry-After`）；默认滑动窗口限流 `60 req/min`（每令牌/IP），重型工具 `psb_build_or_publish`、`psb_preview_and_audit`、`psb_publish_and_deploy` 额外限流 `10 req/min`（`429`）；`read-only` 令牌采用严格白名单阻断全部写工具（`403`）；过期令牌返回 `401`（`reason: 'mcp-token-expired'`）；`lastUsedAt` 按 `>= 60s` 节流写盘；脱敏审计记录追加至 `.studio/mcp-audit.jsonl`（`0600`，`2 MiB` 轮转 `.1`）。 |
| `GET` | `/api/mcp/tokens` | `psb_session` Cookie | 列出脱敏令牌摘要（`tokenId`、`label`、`prefix`、`scope`、`expiresAt?`、`expired?`、`active`、`createdAt`、`lastUsedAt?`、`revokedAt?`）。 |
| `POST` | `/api/mcp/tokens` | `psb_session` Cookie | 请求体允许 `{ label, scope?, expiresAt? }`（缺省 `scope: 'read-write'`）；活跃令牌上限 `20`（超限回 `precondition / token-limit`）；仅签发当次返回明文令牌，盘面仅存加盐 SHA-256（`0600`）。 |
| `POST` | `/api/mcp/tokens/:tokenId/revoke` | `psb_session` Cookie | 吊销指定令牌并立即失效（不占活跃名额）。 |
| `GET` | `/api/mcp/audit` | `psb_session` Cookie | 只读查询远程 MCP 审计日志（query 可选 `?limit=1..200&filter=all\|blocked&tokenId=...`），返回 `{ events, total }`；桌面模式返回 `403 server-only`。 |

## 7. 第 2 期桌面端多平台一键同步上线接口（ADR-0106 / D-307）

仅在 `runtimeMode === 'desktop'` 开放（`server` 模式一律 `403 desktop-only`），全部响应遵循 `{ ok, value } / Failure` 信封与 `x-psb-token` + 同源校验；服务层严禁落盘任何接口入参中的 `credentials`，报错文本须脱敏：

| 方法 | 路径 | 请求 | 成功载荷 / 语义 |
| --- | --- | --- | --- |
| `GET` | `/api/deploy/overview` | — | `{ targets, ledger, snapshots }`（只读聚合 `.studio/deploy-targets.json`、`.studio/deployments.json` 与 `.studio/deploy-snapshots/` 最近 `K=3` 快照摘要，绝不含密钥） |
| `POST` | `/api/deploy/targets` | `{ target }` | `{ targets }`（校验非敏感目标参数并拒绝疑似密钥/令牌写入后原子保存至 `.studio/deploy-targets.json`） |
| `POST` | `/api/deploy/preflight` | `{ target, credentials }` | `DeployPreflightResult`（核对 `dist/` 就绪度与远端平台权限/配置，只读不写盘） |
| `POST` | `/api/deploy/plan` | `{ target, credentials }` | `DeploySyncPlan`（计算受管文件 `added / updated / deleted / unchangedCount` 差量预览） |
| `POST` | `/api/deploy/sync` | `{ target, credentials, editionTag?, note? }` | `202 { taskId }`（占用 `TaskRunner` `'deploy-sync'` 槽位，与 `build`/`publish` 互斥；通过 `/api/events` 推送 `task.progress` 与 `task.done`，任务结果可通过 `GET /api/deploy/status/:taskId` 查询） |
| `POST` | `/api/deploy/rollback` | `{ target, credentials, remoteDeploymentId?, commitSha?, snapshotId?, editionTag? }` | `202 { taskId }`（同样走 `TaskRunner` `'deploy-sync'` 与 SSE，按平台原子恢复历史版本并执行公网巡检写回档案单） |
| `GET` | `/api/deploy/status/:taskId` | — | `{ taskId, status: 'running' \| 'done', kind: 'sync' \| 'rollback', result? }`（返回无密钥同步/恢复执行摘要；未命中给 `precondition / not-found`） |
| `POST` | `/api/deploy/snapshots/clear` | `{}` | `{ clearedCount, freedBytes }`（清理项目内 `.studio/deploy-snapshots/` 全部本地恢复快照） |

## 8. R2-A 统一回收站、Git 安全正向还原与 R2-B 多语言编辑契约（ADR-0117 / ADR-0118 / ADR-0121）

> `R2-A` 已在 `apps/studio/` 接线 §8.1 原片回收站、§8.2、桌面端 `.tar.gz` 备份导出及 `POST /api/auth/change-password`；`ADR-0121`（第 6 批 `R-M06`）将 §8.1 扩展为四类统一回收站（原片 / 作品 / 合集 / 页面）并保持全部 `/api/trash/assets*` 旧路径向后兼容；§8.3 多语言保存扩展由 `R2-B` 接线。

### 8.1 统一回收站路由（R2-A + ADR-0121，调用 `.lock` + `423` AI 锁守卫 + `v2WriteGateFailure`）

| 方法 | 路径 | 请求 | 成功载荷 / 语义 |
| --- | --- | --- | --- |
| `GET` | `/api/content/asset/:id/references` | — | `{ id, references: { kind: 'single-work' \| 'series-member' \| 'series-cover' \| 'page-catalog' \| 'page-block-binding' \| 'watermark-logo', id: string }[] }`（只读调用 `findAssetReferences`，不取锁） |
| `POST` | `/api/content/asset/:id/delete` | `{ confirm: true }` | `{ id, trashPath, fileMissing? }`（锁内调用 `moveAssetToTrash`；存在引用返回 `precondition / referenced` 并附 `references`；原片移入 `.trash/assets/<id>/`；变更后广播 `state.changed` 与 `file.changed`） |
| `GET` | `/api/trash` | query 可选 `kind=asset\|work\|collection\|page` | `{ items: TrashedItemEntry[], counts: { all, asset, work, collection, page } }`（只读调用 `listTrashedItems`，按 `deletedAt` 倒序并标注实时 `fileMissing`，清单缺失/损坏回空列表） |
| `GET` | `/api/trash/assets` | — | `{ items: TrashedAssetEntry[] }`（只读调用 `listTrashedAssets`，兼容旧接口；清单缺失/损坏回 `[]`） |
| `POST` | `/api/trash/assets/:id/restore` | `{ confirm: true }` | `{ asset, changedPaths, commit }`（锁内调用 `restoreAssetFromTrash`；ID 冲突回 `already-exists`、目标已占用回 `target-exists`、文件缺失回 `file-missing`；存在 `.git` 时执行隔离提交并广播 `state.changed` 与 `file.changed`） |
| `POST` | `/api/trash/assets/:id/purge` | `{ confirm: true, permanent: true }` | `{ id, removedFile }`（锁内调用 `purgeTrashedAsset`；严格二次确认并限定 `<root>/.trash/assets/<ULID>` 围栏内单条清理；变更后广播 `state.changed` 与 `file.changed`） |
| `POST` | `/api/trash/:kind/:id/restore` | `{ confirm: true }`（`:kind ∈ works \| collections \| pages`） | `{ kind, id, title, changedPaths, commit, reattachedCollectionIds?, skippedCollectionIds?, reattachedWorkIds?, skippedWorkIds?, parentPromotedToRoot?, hadNavigationSlots?, adjustedAddresses?, checkRecommended? }`（锁内调用 `restoreWorkFromTrash` / `restoreCollectionFromTrash` / `restorePageFromTrash`；作品缺原片回 `precondition / missing-asset` 并附 `missingAssetIds`，单图原片已被其他在册单图占用回 `precondition / single-asset-conflict` 并附 `conflictingWorkId`，重复首页/`detail-preset` 回 `home-protected`/`detail-preset-exists`，父级缺失自动升顶，页面默认不自动挂回顶部导航；存在非空 `.git` 仓时执行隔离提交（支持 `pendingHistory` 恢复标记并兼容空仓 `unborn-head`），锁内抑制监听并在成功后广播含 `commit` 的 `state.changed` 与 `file.changed`） |
| `POST` | `/api/trash/:kind/:id/purge` | `{ confirm: true, permanent: true }`（`:kind ∈ works \| collections \| pages`） | `{ kind, id, removedFile, changedPaths? }`（锁内调用 `purgeTrashedContent`；严格二次确认并限定 `.trash/content/<dir>/<ULID>.<ext>` 围栏内单文件 `unlink`；彻底清理作品/页面且盘上无同 ID 活体时同步裁剪 `project.addresses` 释放旧地址并在 `changedPaths` 非空时抑制监听、写入隔离 Git 提交；成功后广播 `state.changed` 且绝不广播 `.trash/` 的 `file.changed`） |

### 8.2 Git 历史差异预览与安全正向还原路由（R2-A）

| 方法 | 路径 | 请求 | 成功载荷 / 语义 |
| --- | --- | --- | --- |
| `GET` | `/api/timeline/:commit/diff` | — | `{ commit, files: string[], diff: string, truncated: boolean }`（只读调用 `gitShowCommitDiff`；非法哈希返回 `400 usage`；默认 `256 KiB` UTF-8 安全截断） |
| `POST` | `/api/timeline/restore` | `{ commit: string, confirm: true }` | `{ restoredCommitId, targetCommitId, previousCommitId, snapshotCommitId: string \| null, checkRecommended: true }`（非法哈希返回 `400 usage`；锁内经 `GitService.restoreCommitForward` 串行队列执行：脏工作区先自动快照，再基于目标提交 tree 创建新的正向还原提交；严禁 `git reset --hard`；重载快照并广播 `state.changed` 与 `file.changed`；返回需提醒重新运行检查） |

### 8.3 桌面整站备份导出、自托管改密与多语言保存扩展（R2-A / R2-B）

- **桌面端开放 `POST /api/backup/archive`（R2-A）**：`desktop` 与 `server` 双模式均支持导出完整 `.tar.gz` 站点备份包（`/api/backup/restore/*` 仍仅限 `server` 模式）。
- **自托管应用内改密 `POST /api/auth/change-password`（R2-A）**：仅 `server` 模式且已登录会话可用，校验旧口令、重写 `auth.json`（`0600`）、吊销其余会话并签发新 Cookie。
- **多语言标题与站点语言列表保存（R2-B，已接线）**：`POST /api/save` 对 `kind: 'asset' | 'work' | 'collection' | 'page'` 接受可选 `titleLocalized`、`nameLocalized`、`sceneNotesLocalized` 补丁（均经 `@psb/core-schema` 校验，保留必填主值并在源语言下双向同步）；`kind: 'project'` 已解锁受校验的 `site.locales` / `site.sourceLocale` / `site.footer` 更新（校验 `locales` 非空、无重复且始终包含 `sourceLocale`，新增语言自动补齐首页 `index` 地址且移除语言保留既有翻译与地址）。
