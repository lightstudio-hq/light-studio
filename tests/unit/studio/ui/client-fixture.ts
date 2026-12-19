/**
 * 测试夹具：与 HTTP client 同一个 `StudioClient` 形状的内存实现
 * （studio-http.md 的信封与载荷照抄），供 `tests/unit/studio/ui/**` 的界面
 * 单测当数据源用。数据是一个典型项目的假样，不追求真实。
 *
 * 来源：建仓期「dev 无服务也能跑」的内存数据层（原 apps/studio/src/ui/data/ 内，已删）
 * 随波次 3 S2 删通路时整体迁入测试树改名保留——8 个界面套件依赖其可变行为
 * （保存/删除/换父环/usage 反推），重写紧凑桩的失真风险大于收益；主会话可
 * 另立瘦身批。与契约的已知差异两处（`/api/state` 的 works/pages 明细是契约
 * 未冻结的扩展假设；`buildPreview` 同步翻就绪而真实服务走事件流）。
 *
 * 与真实服务的信封语义一致：precondition reason、`paths`/`children` 牵连、
 * home-protected 等按 studio-http.md §3 抄——`client-fixture.test.ts` 把这些
 * 当「可执行样例」钉住，权威变了会咬出偏差。
 */
import type { StudioClient } from '../../../../apps/studio/src/ui/data/client.js';
import type {
  ApiResult,
  AssetDetailPayload,
  AuthStatusPayload,
  BackupArchivePayload,
  BackupRestoreCommitPayload,
  BackupRestoreInitPayload,
  BatchCreateWorksPayload,
  BatchUpdateAssetsPayload,
  CheckPayload,
  CreateWorkRequest,
  DeployClearSnapshotsPayload,
  DeployOverviewPayload,
  ImportApplyPayload,
  ImportScanPayload,
  LibraryPayload,
  McpApplyPayload,
  McpClientId,
  McpPresetsPayload,
  PageFallbackDigestsPayload,
  PreviewBuildView,
  ProjectView,
  PublishReleasesPayload,
  PublishRollbackPayload,
  ReapplyProtectionPayload,
  RemoveFromCollectionPayload,
  RescanExifPayload,
  ServerSiteInitPayload,
  SiteTemplatesPayload,
  SiteView,
  StatePayload,
  StyleSwapPayload,
  StyleSwapRestorePayload,
  StyleSwapSnapshotPayload,
  TemplateDuplicatePayload,
  TemplateSummaryView,
  TimelinePayload,
  UploadCommitPayload,
  UploadInitPayload,
} from '../../../../apps/studio/src/ui/data/types.js';

/** ULID 形状的假 id（Crockford base32，26 位；不含 I/L/O/U）。 */
function fixtureId(tail: string): string {
  return `01JCQK5M7N9P2R4T6V8W0X2Z${tail}`.slice(0, 26);
}

/**
 * ULID 形状判定（与 `@psb/project-io` 的 `ID_PATTERN` 同式）：换父环校验只认
 * ULID 形状的 id（形状校验归 schema 的口径与真实服务一致）。不直接 import
 * project-io——它是 Node 侧包，走 tsx/vitest 的 Node 环境虽无 bundle 问题，
 * 但夹具保持零依赖；权威式样变了这里会由 client-fixture 测试（invalid-parent
 * 用例）咬出偏差。
 */
const ULID_SHAPE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

const WORK_COVER = fixtureId('4A');
const WORK_ALLEY = fixtureId('4B');
const PAGE_HOME = fixtureId('6C');
const PAGE_GALLERY = fixtureId('6D');
const PAGE_ABOUT = fixtureId('6E');

/** 素材库假样：单图作品一张、组照封面一张、未引用视频一段（Wave 4 S2）。 */
const ASSET_ALLEY = fixtureId('8A');
const ASSET_TIDE_1 = fixtureId('8B');
const ASSET_CLIP = fixtureId('8C');

const FIXTURE_ASSETS = [
  {
    id: ASSET_ALLEY,
    path: 'assets/originals/aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe.png',
    mime: 'image/png',
    width: 1200,
    height: 800,
    sha256: 'aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe',
    title: '巷口',
  },
  {
    id: ASSET_TIDE_1,
    path: 'assets/originals/bb82e1f2d5c3a4b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3f.png',
    mime: 'image/png',
    width: 1600,
    height: 900,
    sha256: 'bb82e1f2d5c3a4b6c7d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3f',
    title: '潮汐之间 01',
  },
  {
    id: ASSET_CLIP,
    path: 'assets/originals/cc93d2e3c4b5a6d7e8f9a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f.mp4',
    mime: 'video/mp4',
    width: 1920,
    height: 1080,
    sha256: 'cc93d2e3c4b5a6d7e8f9a0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2c3d4e5f',
    title: '街景短片',
  },
] as const;

/** 合集树假样（Wave 4 S4）：根级「山野合集」+ 其下「河岸子集」，成员引用夹具作品。 */
const COLLECTION_MTN = fixtureId('1C');
const COLLECTION_RIVER = fixtureId('2C');

/** 夹具里一条合集（`content/collections.json` 的一条，S4 起可变）。 */
interface FixtureCollection {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly nameLocalized?: Readonly<Record<string, string>>;
  readonly order: number;
  readonly workIds: readonly string[];
}

function initialCollections(): FixtureCollection[] {
  return [
    {
      id: COLLECTION_MTN,
      parentId: null,
      name: '山野合集',
      order: 0,
      workIds: [WORK_COVER, WORK_ALLEY],
    },
    {
      id: COLLECTION_RIVER,
      parentId: COLLECTION_MTN,
      name: '河岸子集',
      order: 0,
      workIds: [],
    },
  ];
}

/** 夹具里一件作品的内容（`GET /api/content/work/:id` 的 frontmatter + 正文）。 */
interface FixtureWorkContent {
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
}

/**
 * 夹具里一个页面的内容（`GET /api/content/page/:id` 的 frontmatter + 正文，
 * Wave 4 S5）：形状照 PageSchema（data-model.md §6.2）；`savePage` 真改这份
 * 存储，页面编辑在夹具 下也能往返，列表投影从同一份存储推导（标题/导航/撤下
 * 与编辑结果同源）。
 */
interface FixturePageContent {
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
}

const FIXTURE_INTRO = {
  home: { 'zh-CN': '临水映像的门面：一份目录、一章近作。', en: 'The front page of Linshui.' },
  gallery: { 'zh-CN': '近作都在这里，按合集组织。', en: 'Recent works, organised by collection.' },
  about: { 'zh-CN': '摄影师林晚，常驻江南。', en: 'Lin Wan, a photographer based in Jiangnan.' },
} as const;

function initialPageContents(): Map<string, FixturePageContent> {
  return new Map<string, FixturePageContent>([
    [
      PAGE_HOME,
      {
        frontmatter: {
          id: PAGE_HOME,
          kind: 'home',
          parentId: null,
          title: '首页',
          intro: { ...FIXTURE_INTRO.home },
          modules: [],
          inNavigation: true,
          order: 0,
          withdrawn: false,
        },
        body: '首页正文。',
      },
    ],
    [
      PAGE_GALLERY,
      {
        frontmatter: {
          id: PAGE_GALLERY,
          kind: 'gallery',
          parentId: null,
          title: '作品集',
          intro: { ...FIXTURE_INTRO.gallery },
          modules: [],
          inNavigation: true,
          order: 1,
          withdrawn: false,
        },
        body: '作品集正文。',
      },
    ],
    [
      PAGE_ABOUT,
      {
        frontmatter: {
          id: PAGE_ABOUT,
          kind: 'about',
          parentId: null,
          title: '关于',
          intro: { ...FIXTURE_INTRO.about },
          modules: [],
          inNavigation: false,
          order: 2,
          withdrawn: false,
        },
        body: '关于正文。',
      },
    ],
  ]);
}

const FIXTURE_CREATED_AT = '2026-10-18T12:00:00.000Z';

function initialWorkContents(): Map<string, FixtureWorkContent> {
  return new Map<string, FixtureWorkContent>([
    [
      WORK_COVER,
      {
        frontmatter: {
          id: WORK_COVER,
          kind: 'series',
          title: '潮汐之间',
          text: {},
          customFields: [],
          createdAt: FIXTURE_CREATED_AT,
          members: [ASSET_TIDE_1],
          coverAssetId: null,
          sceneNotes: {},
        },
        body: '（示例正文）这是 夹具里的一份组照正文。',
      },
    ],
    [
      WORK_ALLEY,
      {
        frontmatter: {
          id: WORK_ALLEY,
          kind: 'single',
          title: '巷口',
          text: {},
          customFields: [],
          createdAt: FIXTURE_CREATED_AT,
          assetId: ASSET_ALLEY,
        },
        body: '（示例正文）这是 夹具里的一份单图正文。',
      },
    ],
  ]);
}

function initialProject(): ProjectView {
  return {
    schemaVersion: 1,
    site: {
      name: '临水映像',
      author: '林晚',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      preset: 'editorial-black',
      favicon: null,
      footer: { 'zh-CN': '© 临水映像' },
      basePath: '',
    },
    settings: {
      params: { enabled: true },
      defaultLightbox: false,
      localeSwitcher: 'header-dropdown',
    },
    // 导航与页面 frontmatter 的 inNavigation 字面一致（首页/作品集在导航、关于不在）：
    // 夹具按 ADR-0057 从这里派生投影，不在 frontmatter 里读第二份。
    navigation: [
      { pageId: PAGE_HOME, label: { 'zh-CN': '首页', en: 'Home' }, order: 0 },
      { pageId: PAGE_GALLERY, label: { 'zh-CN': '作品集', en: 'Gallery' }, order: 1 },
    ],
    addresses: { 'zh-CN': { [PAGE_HOME]: 'home', [PAGE_GALLERY]: 'works' } },
  };
}

/** works 列表行的投影：只挑列表需要的字段（badge 第一波恒 idle，dirty 是假样）。 */
interface FixtureWorkSummary {
  readonly id: string;
  readonly kind: 'single' | 'series';
  readonly title: string;
  readonly badge: 'idle' | 'dirty';
  /** 封面素材（ADR-0057 / D-196 派生口径，与真实服务同式）：单图 = assetId、组照 = cover ?? members[0] ?? null。 */
  readonly coverAssetId: string | null;
}

function workSummaryOf(content: FixtureWorkContent): FixtureWorkSummary {
  const front = content.frontmatter;
  const kind = front['kind'] === 'series' ? 'series' : 'single';
  // 封面口径与真实服务同一式（studio-http.md §3 state 行，ADR-0057）：单图的封面
  // 就是它唯一的素材；组照显式封面缺省时跟随首张。
  const coverAssetId =
    kind === 'single'
      ? typeof front['assetId'] === 'string'
        ? front['assetId']
        : null
      : typeof front['coverAssetId'] === 'string'
        ? front['coverAssetId']
        : Array.isArray(front['members']) && typeof front['members'][0] === 'string'
          ? front['members'][0]
          : null;
  return {
    id: typeof front['id'] === 'string' ? front['id'] : '',
    kind,
    title: typeof front['title'] === 'string' ? front['title'] : '',
    ...(typeof front['titleLocalized'] === 'object' && front['titleLocalized'] !== null
      ? { titleLocalized: { ...(front['titleLocalized'] as Record<string, string>) } }
      : {}),
    badge: front['id'] === WORK_ALLEY ? 'dirty' : 'idle',
    coverAssetId,
  };
}

/**
 * 页面列表行的投影：列表字段都从同一份页面存储推导（保存后跟着变，S5）；intro 与
 * parentId 原样带出；inNavigation 按 project.navigation 派生（ADR-0057 / D-196，
 * 与真实服务同式——frontmatter 的 inNavigation 字段不是投影来源）。
 */
function pageSummaryOf(
  content: FixturePageContent,
  navigation: ProjectView['navigation'],
): NonNullable<StatePayload['pages']>[number] {
  const front = content.frontmatter;
  const kind = front['kind'];
  const intro = front['intro'];
  const id = typeof front['id'] === 'string' ? front['id'] : '';
  return {
    id,
    kind:
      kind === 'home' || kind === 'about' || kind === 'gallery' || kind === 'detail-preset'
        ? kind
        : 'custom',
    title: typeof front['title'] === 'string' ? front['title'] : '',
    ...(typeof front['titleLocalized'] === 'object' && front['titleLocalized'] !== null
      ? { titleLocalized: { ...(front['titleLocalized'] as Record<string, string>) } }
      : {}),
    intro:
      typeof intro === 'object' && intro !== null ? { ...(intro as Record<string, string>) } : {},
    parentId: typeof front['parentId'] === 'string' ? front['parentId'] : null,
    order: typeof front['order'] === 'number' ? front['order'] : 0,
    inNavigation: navigation.some((entry) => entry.pageId === id),
    withdrawn: front['withdrawn'] === true,
  };
}

/** 板块兼容预校验镜像的注入（ADR-0087 / D-243）：blockId → 该板块支持的页面类型。 */
export interface ClientFixtureOptions {
  readonly blockPageKinds?: Readonly<Record<string, readonly string[]>>;
  readonly authStatus?: AuthStatusPayload;
  readonly setupCode?: string;
  readonly failAuthLockedSec?: number;
}

export function createClientFixture(options?: ClientFixtureOptions): StudioClient {
  const blockPageKinds = options?.blockPageKinds ?? {};
  let authState: AuthStatusPayload = options?.authStatus ?? {
    runtimeMode: 'desktop',
    authMode: 'desktop-token',
    initialized: true,
    authenticated: true,
    setupCodeRequired: false,
  };
  let uploadCounter = 0;
  const uploadSessions = new Map<string, { fileName: string; sha256: string }>();
  let restoreCounter = 0;
  const restoreSessions = new Map<
    string,
    { fileName: string; confirmReplace: boolean; chunks: number }
  >();
  let project = initialProject();
  let revision = 0;
  let previewBuilt = false;
  let fixturePublished = false;
  let collectionCounter = 0;
  let pageCounter = 0;
  const workContents = initialWorkContents();
  const pageContents = initialPageContents();
  const collections = initialCollections();
  const assets: Array<{
    id: string;
    path: string;
    mime: string;
    width: number;
    height: number;
    rawWidth: number;
    rawHeight: number;
    rotation: 0 | 90 | 180 | 270;
    focalPoint?: { x: number; y: number };
    ambientColors?: { top: string; bottom: string };
    sha256: string;
    title: string;
    titleLocalized?: Record<string, string>;
    text?: Record<string, string>;
    locationName?: Record<string, string>;
    params?: readonly { key: string; label: string; value: string; source: 'exif' | 'manual' }[];
  }> = FIXTURE_ASSETS.map((entry) => ({
    ...entry,
    rawWidth: entry.width,
    rawHeight: entry.height,
    rotation: 0 as const,
  }));
  // 模板清单在 夹具里可变：duplicateTemplate 真的往列表里加一条项目模板。
  const templatePresets: TemplateSummaryView[] = [
    {
      templateId: 'editorial-black',
      name: { 'zh-CN': '编辑黑金', 'en-US': 'Editorial Black' },
      contractVersion: 1,
      slots: [{ name: 'page.body', accepts: ['catalog', 'section', 'gallery'] }],
      source: 'builtin',
    },
    {
      templateId: 'full-frame',
      name: { 'zh-CN': '满幅画廊', 'en-US': 'Full Frame' },
      contractVersion: 1,
      slots: [{ name: 'page.body', accepts: ['catalog', 'section', 'gallery'] }],
      source: 'builtin',
    },
  ];

  const workSummaries = (): NonNullable<StatePayload['works']> =>
    [...workContents.values()].map(workSummaryOf);

  const collectionSummaries = (): NonNullable<StatePayload['collections']> =>
    collections.map((collection) => ({
      id: collection.id,
      parentId: collection.parentId,
      name: collection.name,
      ...(collection.nameLocalized === undefined
        ? {}
        : { nameLocalized: { ...collection.nameLocalized } }),
      order: collection.order,
      memberCount: collection.workIds.length,
      workIds: [...collection.workIds],
    }));

  const usageOf = (assetId: string): AssetDetailPayload['usage'] => {
    // 与真实服务同一口径（studio-http.md §3 的 usage 行）：works 反向查。
    let singleWorkId: string | null = null;
    const seriesWorkIds: string[] = [];
    for (const content of workContents.values()) {
      const front = content.frontmatter;
      const workId = typeof front['id'] === 'string' ? front['id'] : '';
      if (front['kind'] === 'single') {
        if (singleWorkId === null && front['assetId'] === assetId) {
          singleWorkId = workId;
        }
      } else if (Array.isArray(front['members']) && front['members'].includes(assetId)) {
        seriesWorkIds.push(workId);
      }
    }
    return { singleWorkId, seriesWorkIds };
  };

  const snapshot = (): ApiResult<StatePayload> => ({
    ok: true,
    value: {
      root: 'C:/Users/demo/Pictures/linshui-site',
      project: structuredClone(project),
      lock: null,
      counts: {
        pages: 3,
        works: workContents.size,
        collections: collections.length,
        assets: assets.length,
      },
      works: workSummaries(),
      assets: assets.map((entry) => structuredClone(entry)),
      collections: collectionSummaries(),
      pages: [...pageContents.values()].map((content) =>
        pageSummaryOf(content, project.navigation),
      ),
    },
  });

  const save: StudioClient['save'] = (request) => {
    revision += 1;
    project = applyPatch(project, request.patch);
    return Promise.resolve({
      ok: true,
      value: { savedAt: new Date().toISOString(), revision },
    });
  };

  return {
    saveComposition: () => Promise.resolve({ ok: false, errorKind: 'precondition' }),
    blocks: () => Promise.resolve({ ok: true, value: { families: [] } }),
    compositions: () => Promise.resolve({ ok: true, value: { families: [] } }),
    health: () =>
      Promise.resolve({
        ok: true,
        value: {
          version: '0.0.0-fixture',
          appVersion: '0.0.0-fixture',
          startedAt: new Date(0).toISOString(),
        },
      }),
    open: (root) =>
      Promise.resolve({
        ok: true,
        value: {
          root,
          project: structuredClone(project),
          counts: {
            pages: 3,
            works: workContents.size,
            collections: collections.length,
            assets: 3,
          },
        },
      }),
    state: () => Promise.resolve(snapshot()),
    save,
    getWorkContent: (id) => {
      const content = workContents.get(id);
      if (content === undefined) {
        // 与真实服务一致：作品文件不存在给 precondition / not-found（§3）。
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/works/${id}.md` },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: {
          id,
          frontmatter: structuredClone(content.frontmatter),
          body: content.body,
        },
      });
    },
    getPageContent: (id) => {
      const content = pageContents.get(id);
      if (content === undefined) {
        // 与真实服务一致：页面文件不存在给 precondition / not-found（§3）。
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: {
          id,
          frontmatter: structuredClone(content.frontmatter),
          body: content.body,
        },
      });
    },
    pageFallbackDigests: (id) => {
      if (!pageContents.has(id)) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: { digests: {} } satisfies PageFallbackDigestsPayload,
      });
    },
    assetDetail: (id) => {
      const asset = assets.find((entry) => entry.id === id);
      if (asset === undefined) {
        // 与真实服务一致：素材不在 assets.json 给 precondition / not-found（§3）。
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: 'content/assets.json' },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: { ...structuredClone(asset), usage: usageOf(id) } satisfies AssetDetailPayload,
      });
    },
    // 夹具没有真实图片字节：给一张同尺寸占位 SVG，只为让界面在无服务时可显示。
    assetImage: (id) => {
      const asset = assets.find((entry) => entry.id === id);
      return Promise.resolve(
        asset === undefined ? null : fixtureImageBlob(asset.width, asset.height),
      );
    },
    importThumb: (sha) =>
      Promise.resolve(/^[0-9a-f]{64}$/u.test(sha) ? fixtureImageBlob(128, 128) : null),
    blockThumb: () => Promise.resolve(null),
    library: () => {
      // 与真实服务同一口径（studio-http.md §3 的 /api/library 行）：usage 由
      // usageOf 反向推导，series 是组照作品的 memberCount。无服务端过滤参数。
      return Promise.resolve({
        ok: true as const,
        value: {
          assets: assets.map((asset) => ({ ...structuredClone(asset), usage: usageOf(asset.id) })),
          series: [...workContents.values()]
            .filter((content) => content.frontmatter['kind'] === 'series')
            .map((content) => ({
              id: typeof content.frontmatter['id'] === 'string' ? content.frontmatter['id'] : '',
              memberCount: Array.isArray(content.frontmatter['members'])
                ? (content.frontmatter['members'] as readonly unknown[]).length
                : 0,
            })),
        } satisfies LibraryPayload,
      });
    },
    createWork: (input: CreateWorkRequest) => {
      const cover = input.kind === 'series' ? input.coverAssetId : undefined;
      const referenced =
        input.kind === 'single'
          ? [input.assetId]
          : [...input.members, ...(cover === undefined || cover === null ? [] : [cover])];
      if (referenced.some((assetId) => !FIXTURE_ASSETS.some((asset) => asset.id === assetId))) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: 'content/assets.json' },
        });
      }
      if (
        input.kind === 'series' &&
        input.coverAssetId !== undefined &&
        input.coverAssetId !== null &&
        !input.members.includes(input.coverAssetId)
      ) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'cover-not-in-members' },
        });
      }
      const id = fixtureId(String(workContents.size + 1).padStart(2, '0') + 'W');
      const frontmatter: Record<string, unknown> =
        input.kind === 'single'
          ? {
              id,
              kind: 'single',
              title: FIXTURE_ASSETS.find((asset) => asset.id === input.assetId)?.title ?? '',
              text: {},
              customFields: [],
              createdAt: new Date().toISOString(),
              assetId: input.assetId,
            }
          : {
              id,
              kind: 'series',
              title: '未命名组照',
              text: {},
              customFields: [],
              createdAt: new Date().toISOString(),
              members: [...input.members],
              coverAssetId: input.coverAssetId ?? null,
              sceneNotes: {},
            };
      workContents.set(id, { frontmatter, body: '' });
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    deleteWork: (id) => {
      if (!workContents.has(id)) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/works/${id}.md` },
        });
      }
      workContents.delete(id);
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    saveWork: (id, patch) => {
      const content = workContents.get(id);
      if (content === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: `content/works/${id}.md` },
        });
      }
      // 与真实服务同一口径：body 键写正文、其余键顶层替换（studio-http.md §3）。
      const requestedBody: unknown = patch['body'];
      const { body: _dropped, ...fields } = patch;
      workContents.set(id, {
        frontmatter: { ...content.frontmatter, ...fields },
        body: typeof requestedBody === 'string' ? requestedBody : content.body,
      });
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: { savedAt: new Date().toISOString(), revision },
      });
    },
    saveAsset: (id, patch) => {
      const asset = assets.find((entry) => entry.id === id);
      if (asset === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: 'content/assets.json' },
        });
      }
      if (typeof patch['title'] === 'string') {
        asset.title = patch['title'];
      }
      if ('titleLocalized' in patch) {
        if (patch['titleLocalized'] === null || patch['titleLocalized'] === undefined) {
          delete asset.titleLocalized;
        } else if (typeof patch['titleLocalized'] === 'object') {
          const entries = Object.entries(patch['titleLocalized'] as Record<string, string>).filter(
            ([, val]) => typeof val === 'string' && val.trim().length > 0,
          );
          if (entries.length === 0) {
            delete asset.titleLocalized;
          } else {
            asset.titleLocalized = Object.fromEntries(entries.map(([k, v]) => [k, v.trim()]));
            const srcVal = asset.titleLocalized[project.site.sourceLocale];
            if (srcVal !== undefined && !('title' in patch)) {
              asset.title = srcVal;
            }
          }
        }
      }
      if (
        patch['text'] !== undefined &&
        typeof patch['text'] === 'object' &&
        patch['text'] !== null
      ) {
        asset.text = { ...(patch['text'] as Record<string, string>) };
      }
      if ('locationName' in patch) {
        if (patch['locationName'] === null || patch['locationName'] === undefined) {
          delete asset.locationName;
        } else if (typeof patch['locationName'] === 'object') {
          const entries = Object.entries(patch['locationName'] as Record<string, string>).filter(
            ([, val]) => val.trim().length > 0,
          );
          if (entries.length === 0) {
            delete asset.locationName;
          } else {
            asset.locationName = Object.fromEntries(entries);
          }
        }
      }
      if ('rotation' in patch) {
        const rot = patch['rotation'];
        if (rot === null || rot === undefined || rot === 0) {
          asset.rotation = 0;
        } else if (rot === 90 || rot === 180 || rot === 270) {
          asset.rotation = rot;
        }
        const swapped = asset.rotation === 90 || asset.rotation === 270;
        asset.width = swapped ? asset.rawHeight : asset.rawWidth;
        asset.height = swapped ? asset.rawWidth : asset.rawHeight;
      }
      if ('focalPoint' in patch) {
        const fp = patch['focalPoint'];
        if (fp === null || fp === undefined) {
          delete asset.focalPoint;
        } else if (
          typeof fp === 'object' &&
          typeof (fp as { x?: unknown }).x === 'number' &&
          typeof (fp as { y?: unknown }).y === 'number'
        ) {
          asset.focalPoint = {
            x: (fp as { x: number }).x,
            y: (fp as { y: number }).y,
          };
        }
      }
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: { savedAt: new Date().toISOString(), revision },
      });
    },
    deletePage: (id) => {
      const content = pageContents.get(id);
      if (content === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      // 首页禁止删除（ADR-0044 / D-183）：与真实服务同一信封——路由层 precondition
      // home-protected（studio-http.md §3 的 page delete 行），夹具不另造语义。
      if (content.frontmatter['kind'] === 'home') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'home-protected', path: `content/pages/${id}.md` },
        });
      }
      pageContents.delete(id);
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    savePage: (id, patch) => {
      const content = pageContents.get(id);
      if (content === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: `content/pages/${id}.md` },
        });
      }
      // 与真实服务同一口径（studio-http.md §3 注）：body 键写正文、其余键顶层
      // 替换（page 与 work 同款 body 特权，ADR-0026 拍板）；frontmatter 校验
      // 权威在服务端（PageSchema），夹具只做合并。
      const requestedBody: unknown = patch['body'];
      const { body: _dropped, ...fields } = patch;
      pageContents.set(id, {
        frontmatter: { ...content.frontmatter, ...fields },
        body: typeof requestedBody === 'string' ? requestedBody : content.body,
      });
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: { savedAt: new Date().toISOString(), revision },
      });
    },
    createPage: (input) => {
      // 与真实服务同一口径（studio-http.md §3，ADR-0056 / D-195）：标题按 trim 校验、
      // 地址查重（I-01）、父页要存在、detail-preset 至多一个（I-09）；格式与字素的
      // 完整校验权威在服务端（checkAddressFormat / graphemeCount），夹具只镜像
      // 界面消费的分支。
      const title = input.title.trim();
      if (title === '') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'usage' as const,
          usage: { arg: 'title', expected: 'trim 后 1–20 个字素（I-03）', received: '空串' },
        });
      }
      const sourceLocale = project.site.sourceLocale;
      const localeTable = project.addresses[sourceLocale] ?? {};
      if (Object.values(localeTable).includes(input.address)) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'duplicate-address', path: 'project.json' },
        });
      }
      const parentId = input.parentId ?? null;
      if (
        parentId !== null &&
        ![...pageContents.values()].some((content) => content.frontmatter['id'] === parentId)
      ) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-parent', path: `content/pages/${parentId}.md` },
        });
      }
      if (
        input.kind === 'detail-preset' &&
        [...pageContents.values()].some(
          (content) => content.frontmatter['kind'] === 'detail-preset',
        )
      ) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'detail-preset-exists', path: 'content/pages' },
        });
      }
      const siblings = [...pageContents.values()].filter(
        (content) => (content.frontmatter['parentId'] ?? null) === parentId,
      );
      const order =
        input.order ??
        (siblings.length === 0
          ? 0
          : Math.max(...siblings.map((content) => Number(content.frontmatter['order'] ?? 0))) + 1);
      pageCounter += 1;
      const id = fixtureId(`${String(pageCounter).padStart(2, '0')}P`);
      const inNavigation = input.inNavigation === true;
      pageContents.set(id, {
        frontmatter: {
          id,
          kind: input.kind,
          parentId,
          title,
          intro: { [sourceLocale]: '' },
          modules: [],
          inNavigation,
          order,
          withdrawn: false,
        },
        body: '',
      });
      project = {
        ...project,
        addresses: {
          ...project.addresses,
          [sourceLocale]: { ...localeTable, [id]: input.address },
        },
        ...(inNavigation
          ? {
              navigation: [
                ...project.navigation,
                {
                  pageId: id,
                  label: { [sourceLocale]: title },
                  order:
                    project.navigation.length === 0
                      ? 0
                      : Math.max(...project.navigation.map((entry) => entry.order)) + 1,
                },
              ],
            }
          : {}),
      };
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    duplicatePage: (id) => {
      // 与真实服务同一口径（studio-http.md §3，ADR-0056 / D-195）：找不到原页
      // not-found；首页与 detail-preset 拒绝复制；深拷贝不复制导航，地址逐语言 -2 自增。
      const source = pageContents.get(id);
      if (source === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      if (source.frontmatter['kind'] === 'home') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: `content/pages/${id}.md` },
        });
      }
      if (source.frontmatter['kind'] === 'detail-preset') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'detail-preset-exists', path: `content/pages/${id}.md` },
        });
      }
      const sourceOrder = Number(source.frontmatter['order'] ?? 0);
      pageCounter += 1;
      const newId = fixtureId(`${String(pageCounter).padStart(2, '0')}P`);
      // 同级顺延在夹具里简化为只落新页 order（界面测试不消费顺延回写）。
      pageContents.set(newId, {
        frontmatter: {
          ...structuredClone(source.frontmatter),
          id: newId,
          inNavigation: false,
          withdrawn: false,
          order: sourceOrder + 1,
        },
        body: source.body,
      });
      const addresses: Record<string, Record<string, string>> = {};
      for (const [locale, table] of Object.entries(project.addresses)) {
        const base = table[id];
        if (base === undefined) {
          addresses[locale] = { ...table };
          continue;
        }
        const taken = new Set(Object.values(table));
        let suffix = 2;
        while (taken.has(`${base}-${suffix}`)) {
          suffix += 1;
        }
        addresses[locale] = { ...table, [newId]: `${base}-${suffix}` };
      }
      project = { ...project, addresses };
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id: newId } });
    },
    setHomePage: (id) => {
      // 与真实服务同一口径（studio-http.md §3，ADR-0086 / D-242）：候选守卫 →
      // kind 互换 + 站点入口语言地址换绑（原首页让位 index-2 系）。夹具镜像界面
      // 消费的分支：拒绝信封同形（含 children 顶层回显），成功不改导航。
      const target = pageContents.get(id);
      if (target === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      const pathOf = (pageId: string): string => `content/pages/${pageId}.md`;
      const invalidState = (
        path: string,
      ): Promise<ApiResult<{ id: string; previousHomeId: string | null }>> =>
        Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path },
        });
      const kind = target.frontmatter['kind'];
      if (
        (kind !== 'about' && kind !== 'gallery' && kind !== 'custom') ||
        target.frontmatter['withdrawn'] === true ||
        typeof target.frontmatter['parentId'] === 'string'
      ) {
        return invalidState(pathOf(id));
      }
      const fronts = [...pageContents.values()].map((content) => content.frontmatter);
      const childIdsOf = (parentId: string): string[] =>
        fronts
          .filter((front) => front['parentId'] === parentId)
          .map((front) => String(front['id']));
      const targetChildren = childIdsOf(id);
      if (targetChildren.length > 0) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: pathOf(id) },
          children: targetChildren,
        });
      }
      const homes = fronts.filter((front) => front['kind'] === 'home');
      if (homes.length > 1) {
        return invalidState(pathOf(id));
      }
      const currentHome = homes[0];
      const homeId = currentHome === undefined ? undefined : String(currentHome['id']);
      if (currentHome !== undefined && homeId !== undefined) {
        const homeChildren = childIdsOf(homeId);
        if (homeChildren.length > 0) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: { reason: 'invalid-state', path: pathOf(id) },
            children: homeChildren,
          });
        }
      }
      // 板块兼容预校验镜像（ADR-0087 / D-243，与真实服务同口径）：接任把目标页变
      // home、原首页变 custom；两页已挂板块在新类型下必须可渲染。blockId 在注入的
      // blockPageKinds 里查不到时按「无法证明兼容」拒绝（简化：不按 blockVersion
      // 细分，与夹具其余简化先例同向）。
      const incompatible: { pageId: string; blocks: string[] }[] = [];
      const collectIncompatible = (pageId: string, nextKind: 'home' | 'custom'): void => {
        const content = pageContents.get(pageId);
        if (content === undefined) {
          return;
        }
        const layout = content.frontmatter['layout'];
        const rawBlocks =
          layout !== null &&
          typeof layout === 'object' &&
          Array.isArray((layout as { blocks?: unknown }).blocks)
            ? ((layout as { blocks: unknown[] }).blocks as readonly unknown[])
            : [];
        const blocks = rawBlocks
          .map((block) =>
            typeof (block as { blockId?: unknown }).blockId === 'string'
              ? String((block as { blockId: unknown }).blockId)
              : null,
          )
          .filter((blockId): blockId is string => blockId !== null)
          .filter((blockId) => {
            const pageKinds = blockPageKinds[blockId];
            return pageKinds === undefined || !pageKinds.includes(nextKind);
          });
        if (blocks.length > 0) {
          incompatible.push({ pageId, blocks });
        }
      };
      collectIncompatible(id, 'home');
      if (homeId !== undefined) {
        collectIncompatible(homeId, 'custom');
      }
      if (incompatible.length > 0) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: pathOf(id) },
          incompatible,
        });
      }
      const locales = Object.keys(project.addresses);
      const homeIndexLocales =
        homeId === undefined
          ? []
          : locales.filter((locale) => (project.addresses[locale] ?? {})[homeId] === 'index');
      const targetHeldLocales = locales.filter(
        (locale) => (project.addresses[locale] ?? {})[id] !== undefined,
      );
      const entryLocales = homeIndexLocales.length > 0 ? homeIndexLocales : targetHeldLocales;
      if (entryLocales.length === 0) {
        return invalidState(pathOf(id));
      }
      const addresses: Record<string, Record<string, string>> = { ...project.addresses };
      for (const locale of entryLocales) {
        const table = project.addresses[locale] ?? {};
        for (const [entityId, existing] of Object.entries(table)) {
          if (entityId === id || entityId === homeId) {
            continue;
          }
          if (existing === 'index') {
            return invalidState('project.json');
          }
        }
        const nextTable: Record<string, string> = { ...table, [id]: 'index' };
        if (homeId !== undefined && table[homeId] === 'index') {
          let suffix = 2;
          while (
            Object.values(table).includes(`index-${String(suffix)}`) ||
            !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(`index-${String(suffix)}`)
          ) {
            suffix += 1;
          }
          nextTable[homeId] = `index-${String(suffix)}`;
        }
        addresses[locale] = nextTable;
      }
      pageContents.set(id, {
        frontmatter: { ...structuredClone(target.frontmatter), kind: 'home' },
        body: target.body,
      });
      if (currentHome !== undefined && homeId !== undefined) {
        const homeContent = pageContents.get(homeId);
        if (homeContent !== undefined) {
          pageContents.set(homeId, {
            frontmatter: { ...structuredClone(homeContent.frontmatter), kind: 'custom' },
            body: homeContent.body,
          });
        }
      }
      project = { ...project, addresses };
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: { id, previousHomeId: homeId ?? null },
      });
    },
    updatePageStructure: (id, input) => {
      // 与真实服务同一口径（studio-http.md §3，ADR-0056 / D-195，12-B S7）：找不到
      // not-found、父页不存在 invalid-parent、成环 parent-cycle；I-07 子树前缀在
      // 界面测试里不消费，桩不做子树地址核对。同级顺延也简化为只落本页 order。
      const source = pageContents.get(id);
      if (source === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: `content/pages/${id}.md` },
        });
      }
      if (input.parentId !== undefined && input.parentId !== null) {
        const parent = pageContents.get(input.parentId);
        if (parent === undefined) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: {
              reason: 'invalid-parent',
              path: `content/pages/${String(input.parentId)}.md`,
            },
          });
        }
        let cursor: string | null = input.parentId;
        while (cursor !== null) {
          if (cursor === id) {
            return Promise.resolve({
              ok: false as const,
              errorKind: 'precondition' as const,
              precondition: { reason: 'parent-cycle', path: `content/pages/${id}.md` },
            });
          }
          cursor =
            typeof pageContents.get(cursor)?.frontmatter['parentId'] === 'string'
              ? (pageContents.get(cursor)?.frontmatter['parentId'] as string)
              : null;
        }
      }
      const nextParentId =
        input.parentId !== undefined ? input.parentId : source.frontmatter['parentId'];
      const nextOrder =
        input.order !== undefined ? input.order : Number(source.frontmatter['order'] ?? 0);
      pageContents.set(id, {
        frontmatter: { ...source.frontmatter, parentId: nextParentId, order: nextOrder },
        body: source.body,
      });
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    updatePageAddress: (id, input) => {
      // 与真实服务同一口径（studio-http.md §3，ADR-0056 / D-195，12-B S7）：语言不在
      // site.locales 给 usage；锁内只动 project.addresses；I-07 / 重复在界面测试里不消费。
      if (!project.site.locales.includes(input.locale)) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'usage' as const,
          usage: { arg: 'locale', expected: 'site.locales 之一', received: input.locale },
        });
      }
      // 站点入口地址守卫镜像（ADR-0087 / D-244，与真实服务同口径）：该页在该语言
      // 现持 index（当前首页的语言根）时拒绝改走。
      const currentTable = project.addresses[input.locale] ?? {};
      if (currentTable[id] === 'index') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'entry-address-protected', path: `content/pages/${id}.md` },
        });
      }
      const table = project.addresses[input.locale] ?? {};
      project = {
        ...project,
        addresses: { ...project.addresses, [input.locale]: { ...table, [id]: input.address } },
      };
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    createCollection: (input) => {
      // 与真实服务同一口径（studio-http.md §3）：parentId 给了但不存在 → precondition。
      if (input.parentId !== null && input.parentId !== undefined) {
        const parent = collections.find((collection) => collection.id === input.parentId);
        if (parent === undefined) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: { reason: 'not-found', path: 'content/collections.json' },
          });
        }
      }
      // order 取同级最大值 +1（空同级为 0），与 createCollectionInsideLock 相同。
      const siblings = collections.filter(
        (collection) => collection.parentId === (input.parentId ?? null),
      );
      const order = siblings.length === 0 ? 0 : Math.max(...siblings.map((s) => s.order)) + 1;
      collectionCounter += 1;
      const id = fixtureId(`${String(collectionCounter).padStart(2, '0')}C`);
      collections.push({
        id,
        parentId: input.parentId ?? null,
        name: input.name,
        order,
        workIds: [],
      });
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    deleteCollection: (id) => {
      const target = collections.find((collection) => collection.id === id);
      if (target === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found', path: 'content/collections.json' },
        });
      }
      const children = collections
        .filter((collection) => collection.parentId === id)
        .map((collection) => collection.id);
      if (children.length > 0) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'has-children', path: 'content/collections.json' },
          children,
        });
      }
      const index = collections.indexOf(target);
      if (index >= 0) {
        collections.splice(index, 1);
      }
      revision += 1;
      return Promise.resolve({ ok: true as const, value: { id } });
    },
    assignTopic: () => Promise.resolve({ ok: true, value: { workIds: [] } }),
    saveCollection: (id, patch) => {
      const target = collections.find((collection) => collection.id === id);
      if (target === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-state', path: 'content/collections.json' },
        });
      }
      // 与真实服务同一口径（studio-http.md §3，ADR-0026 拍板）：换父的跨条目
      // 校验——parentId 指向不存在的合集给 invalid-parent，指向自己或自己的
      // 后代给 parent-cycle；形状校验归 schema（非 ULID 字符串不在这里抢）。
      if (typeof patch['parentId'] === 'string' && ULID_SHAPE.test(patch['parentId'])) {
        const requested = patch['parentId'];
        if (!collections.some((collection) => collection.id === requested)) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: {
              reason: 'invalid-parent',
              path: 'content/collections.json',
            },
          });
        }
        const parentOf = new Map(collections.map((c) => [c.id, c.parentId]));
        let cursor: string | null | undefined = requested;
        const seen = new Set<string>();
        let cyclic = requested === id;
        while (typeof cursor === 'string' && !seen.has(cursor)) {
          seen.add(cursor);
          if (cursor === id) {
            cyclic = true;
            break;
          }
          cursor = parentOf.get(cursor);
        }
        if (cyclic) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: { reason: 'parent-cycle', path: 'content/collections.json' },
          });
        }
      }
      const index = collections.indexOf(target);
      const rawNameLocalized = patch['nameLocalized'];
      const nextNameLocalized =
        'nameLocalized' in patch
          ? rawNameLocalized === null || rawNameLocalized === undefined
            ? undefined
            : typeof rawNameLocalized === 'object' && !Array.isArray(rawNameLocalized)
              ? Object.fromEntries(
                  Object.entries(rawNameLocalized as Record<string, string>)
                    .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
                    .map(([k, v]) => [k, v.trim()]),
                )
              : target.nameLocalized
          : target.nameLocalized;
      const merged: FixtureCollection = {
        ...target,
        name:
          typeof patch['name'] === 'string'
            ? patch['name']
            : (nextNameLocalized?.[project.site.sourceLocale] ?? target.name),
        ...(nextNameLocalized !== undefined && Object.keys(nextNameLocalized).length > 0
          ? { nameLocalized: nextNameLocalized }
          : {}),
        parentId:
          'parentId' in patch &&
          (typeof patch['parentId'] === 'string' || patch['parentId'] === null)
            ? patch['parentId']
            : target.parentId,
        order: typeof patch['order'] === 'number' ? patch['order'] : target.order,
        workIds: Array.isArray(patch['workIds'])
          ? (patch['workIds'] as readonly string[])
          : target.workIds,
      };
      if (nextNameLocalized === undefined || Object.keys(nextNameLocalized).length === 0) {
        delete (merged as { nameLocalized?: Readonly<Record<string, string>> }).nameLocalized;
      }
      collections[index] = merged;
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: { savedAt: new Date().toISOString(), revision },
      });
    },
    runCheck: () => Promise.resolve(sampleCheck()),
    buildPreview: () => {
      previewBuilt = true;
      return Promise.resolve({ ok: true, value: { taskId: '01JCQK5M7N9P2R4T6V8W0X2Z4F' } });
    },
    templates: () =>
      Promise.resolve({
        ok: true as const,
        value: {
          presets: templatePresets.map((preset) => ({ ...preset })),
          current: project.site.preset ?? '',
        },
      }),
    swapTemplate: (preset: string) => {
      project = { ...project, site: { ...project.site, preset } };
      return Promise.resolve({ ok: true as const, value: { preset } });
    },
    duplicateTemplate: ({ from, to }): Promise<ApiResult<TemplateDuplicatePayload>> => {
      const index = templatePresets.findIndex((preset) => preset.templateId === from);
      const source = index < 0 ? undefined : templatePresets[index];
      if (source === undefined || source.source !== 'builtin') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'not-found' },
        });
      }
      const existing = templatePresets.find((preset) => preset.templateId === to);
      if (existing?.source === 'project') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'target-not-empty', path: `templates/${to}` },
        });
      }
      const shadowsBuiltin = existing !== undefined;
      // 同 id 项目模板整目录覆盖内置：清单里只留一条 project（与真实合并口径一致）。
      const next = templatePresets.filter((preset) => preset.templateId !== to);
      next.push({ ...source, templateId: to, source: 'project' });
      next.sort((left, right) =>
        left.templateId < right.templateId ? -1 : left.templateId > right.templateId ? 1 : 0,
      );
      templatePresets.splice(0, templatePresets.length, ...next);
      return Promise.resolve({
        ok: true as const,
        value: { templateId: to, source: 'project' as const, shadowsBuiltin },
      });
    },
    // 夹具的发布：第一次没有记录（not-found），发布成功后回一份 §10 形状的样例记录。
    publish: () => {
      fixturePublished = true;
      return Promise.resolve({
        ok: true as const,
        value: { taskId: '01JCQK5M7N9P2R4T6V8W0X2Z4F' },
      });
    },
    publishRecord: () =>
      Promise.resolve(
        fixturePublished
          ? {
              ok: true as const,
              value: {
                publishId: '01JCQK5M7N9P2R4T6V8W0X2Z4F',
                buildId: '01JCQK5M7N9P2R4T6V8W0X2Z4F',
                publishedAt: '2026-10-18T00:00:00.000Z',
                previousPublishId: null,
                manifestDigest: 'aa'.repeat(32),
                blocking: [],
                excluded: [],
              },
            }
          : {
              ok: false as const,
              errorKind: 'precondition' as const,
              precondition: { reason: 'not-found' },
            },
      ),
    // 夹具的导出（ADR-0050）：dist/ 还没构建给 precondition / dist-missing（与真实
    // 服务端同 reason 同 path），构建过回一份成功载荷（out 是绝对路径形状的样例）。
    exportZip: () =>
      Promise.resolve(
        previewBuilt
          ? {
              ok: true as const,
              value: {
                out: 'C:/psb-projects/typical/exports/site-20261018-000000.zip',
                files: 3,
                bytes: 1024,
              },
            }
          : {
              ok: false as const,
              errorKind: 'precondition' as const,
              precondition: { reason: 'dist-missing', path: 'dist' },
            },
      ),
    checkExportedSite: () =>
      Promise.resolve(
        previewBuilt
          ? {
              ok: true as const,
              value: {
                status: 'ok' as const,
                dist: 'dist',
                artifacts: [
                  {
                    locale: 'zh-CN',
                    dir: 'dist/zh-CN',
                    buildId: '01JCQK5M7N9P2R4T6V8W0X2Z4F',
                    pages: ['index.html'],
                  },
                ],
                findings: [],
                counts: {
                  pages: 1,
                  checkedReferences: 0,
                  externalSkipped: 0,
                  anchorSkipped: 0,
                  specialSkipped: 0,
                  problems: 0,
                },
              },
            }
          : {
              ok: false as const,
              errorKind: 'precondition' as const,
              precondition: { reason: 'dist-missing', path: 'dist' },
            },
      ),
    probePreview: () => Promise.resolve(previewBuilt ? { state: 'ready' } : { state: 'missing' }),
    // 与 buildPreview 的任务 id 同一份假版本号；时间是固定值，测试不做时区断言。
    previewBuild: (): Promise<PreviewBuildView | null> =>
      Promise.resolve(
        previewBuilt
          ? {
              buildId: '01JCQK5M7N9P2R4T6V8W0X2Z4F',
              builtAt: '2026-10-18T00:00:00.000Z',
            }
          : null,
      ),
    // 夹具没有事件流：构建状态靠 buildPreview 的返回值自己推进（见 StudioApp）。
    subscribe: () => () => undefined,
    importScan: (input) =>
      Promise.resolve({
        ok: true,
        value: {
          directory: input.directory,
          total: 2,
          candidates: [
            {
              path: `${input.directory.replace(/\\/g, '/')}/IMG_0001.png`,
              fileName: 'IMG_0001.png',
              bytes: 74,
              mime: 'image/png',
              width: 8,
              height: 8,
              sha256: 'a'.repeat(64),
              duplicateOf: null,
            },
            {
              path: `${input.directory.replace(/\\/g, '/')}/IMG_0002.png`,
              fileName: 'IMG_0002.png',
              bytes: 74,
              mime: 'image/png',
              width: 8,
              height: 8,
              sha256: '017f106070fc52d36283942ca5215e72bbf52dc864e8916fd84b39fbdb29fe07',
              duplicateOf: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
            },
          ],
        },
      } satisfies ApiResult<ImportScanPayload>),
    importApply: () =>
      Promise.resolve({
        ok: true,
        value: {
          imported: [
            {
              assetId: '01JD8Q2W3X4Y5Z6A7B8C9DBA01',
              sha256: 'b'.repeat(64),
              originalPath: 'assets/originals/' + 'b'.repeat(64) + '.png',
              workId: '01JD8Q2W3X4Y5Z6A7B8C9DBW01',
            },
          ],
          skipped: [{ path: 'IMG_0002.png', reason: 'duplicate' }],
        },
      } satisfies ApiResult<ImportApplyPayload>),
    rescanAssetsExif: () =>
      Promise.resolve({
        ok: true as const,
        value: {
          scanned: FIXTURE_ASSETS.length,
          updated: 0,
          skipped: FIXTURE_ASSETS.length,
          failed: 0,
          updatedIds: [],
        } satisfies RescanExifPayload,
      }),
    batchUpdateAssets: (input) =>
      Promise.resolve({
        ok: true as const,
        value: { updatedIds: [...input.ids] } satisfies BatchUpdateAssetsPayload,
      }),
    batchCreateWorks: (input) =>
      Promise.resolve({
        ok: true as const,
        value: {
          createdIds:
            input.mode === 'series' ? ['01JD8Q2W3X4Y5Z6A7B8C9DBW99'] : [...input.assetIds],
          skippedAssetIds: [],
        } satisfies BatchCreateWorksPayload,
      }),
    removeFromCollection: (input) =>
      Promise.resolve({
        ok: true as const,
        value: {
          collectionId: input.collectionId,
          removedIds: [...input.workIds],
          memberCount: 0,
        } satisfies RemoveFromCollectionPayload,
      }),
    reapplyMediaProtection: () =>
      Promise.resolve({
        ok: true as const,
        value: {
          total: FIXTURE_ASSETS.length,
          rebuilt: 0,
          cached: FIXTURE_ASSETS.length,
          failed: 0,
        } satisfies ReapplyProtectionPayload,
      }),
    authStatus: () => Promise.resolve({ ok: true as const, value: { ...authState } }),
    authSetup: (input) => {
      if (authState.initialized) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'auth-already-initialized' },
        });
      }
      if (authState.setupCodeRequired && input.setupCode !== (options?.setupCode ?? 'SETUP-1234')) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-setup-code' },
        });
      }
      if (input.siteInit !== undefined) {
        if (authState.projectInitialized === true) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'precondition' as const,
            precondition: { reason: 'project-already-initialized' },
          });
        }
        const trimmedName = input.siteInit.name.trim();
        if (trimmedName.length === 0) {
          return Promise.resolve({
            ok: false as const,
            errorKind: 'usage' as const,
            usage: { arg: 'name', expected: '非空站点名称', received: input.siteInit.name },
          });
        }
        project = {
          ...project,
          site: {
            ...project.site,
            name: trimmedName,
            author: input.siteInit.author?.trim() ?? '',
          },
        };
      }
      authState = {
        ...authState,
        initialized: true,
        authenticated: true,
        setupCodeRequired: false,
        ...(input.siteInit === undefined ? {} : { projectInitialized: true }),
      };
      return Promise.resolve({ ok: true as const, value: { authenticated: true as const } });
    },
    authLogin: (input) => {
      if (!authState.initialized) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'auth-not-initialized' },
        });
      }
      if (options?.failAuthLockedSec !== undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'auth-locked' },
          retryAfterSec: options.failAuthLockedSec,
          lockRetryAfterSec: options.failAuthLockedSec,
        });
      }
      if (input.password.trim() === '') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'invalid-credentials' },
        });
      }
      authState = { ...authState, authenticated: true };
      return Promise.resolve({ ok: true as const, value: { authenticated: true as const } });
    },
    authLogout: () => {
      authState = { ...authState, authenticated: false };
      return Promise.resolve({ ok: true as const, value: { authenticated: false as const } });
    },
    initServerSite: (input) => {
      if (authState.projectInitialized === true) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'project-already-initialized' },
        });
      }
      const siteName = input.name.trim();
      if (siteName.length === 0) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'usage' as const,
          usage: { arg: 'name', expected: '非空站点名称', received: input.name },
        });
      }
      project = {
        ...project,
        site: {
          ...project.site,
          name: siteName,
          author: input.author?.trim() ?? '',
        },
      };
      authState = { ...authState, projectInitialized: true };
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: {
          root: '/srv/psb-fixture',
          siteName,
          siteTemplate: input.siteTemplate ?? 'swiss-editorial-portfolio',
          createdCount: 8,
        } satisfies ServerSiteInitPayload,
      });
    },
    uploadInit: (input) => {
      if (input.bytes > 104_857_600) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'file-too-large' },
        });
      }
      if (input.sha256 !== undefined) {
        const duplicate = FIXTURE_ASSETS.find((asset) => asset.sha256 === input.sha256);
        if (duplicate !== undefined) {
          return Promise.resolve({
            ok: true as const,
            value: {
              status: 'duplicate' as const,
              existingAssetId: duplicate.id,
            } satisfies UploadInitPayload,
          });
        }
      }
      uploadCounter += 1;
      const uploadId = `upload-${String(uploadCounter)}`;
      uploadSessions.set(uploadId, {
        fileName: input.fileName,
        sha256: input.sha256 ?? 'd'.repeat(64),
      });
      return Promise.resolve({
        ok: true as const,
        value: {
          status: 'ready' as const,
          uploadId,
          chunkSize: 4_194_304,
          maxConcurrency: 3,
        } satisfies UploadInitPayload,
      });
    },
    uploadChunk: (uploadId, index, chunk) => {
      if (!uploadSessions.has(uploadId)) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'upload-not-found' },
        });
      }
      const bytes = chunk instanceof Blob ? chunk.size : chunk.byteLength;
      return Promise.resolve({ ok: true as const, value: { index, bytes } });
    },
    uploadCommit: (uploadId, input) => {
      if (input?.createWorks !== undefined && (input.createWorks as boolean) !== false) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'usage' as const,
          usage: { arg: 'createWorks', expected: 'false', received: 'true' },
        });
      }
      const session = uploadSessions.get(uploadId);
      if (session === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'upload-not-found' },
        });
      }
      uploadSessions.delete(uploadId);
      const assetId = fixtureId(`${String(uploadCounter).padStart(2, '0')}U`);
      return Promise.resolve({
        ok: true as const,
        value: {
          assetId,
          sha256: session.sha256,
          originalPath: `assets/originals/${session.sha256}.jpg`,
          workId: null,
        } satisfies UploadCommitPayload,
      });
    },
    publishRollback: (input) => {
      if (!fixturePublished) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'no-previous-release' },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: {
          publishId: input?.targetPublishId ?? '01JCQK5M7N9P2R4T6V8W0X2Z4F',
          previousPublishId: null,
          rolledBackAt: '2026-10-18T00:00:00.000Z',
          retainedReleases: ['01JCQK5M7N9P2R4T6V8W0X2Z4F'],
        } satisfies PublishRollbackPayload,
      });
    },
    publishReleases: () =>
      Promise.resolve({
        ok: true as const,
        value: {
          configured: false,
          currentPublishId: null,
          releases: [],
        } satisfies PublishReleasesPayload,
      }),
    downloadBackupArchive: (input) => {
      const blob = new Blob(['fixture-tar-gz'], { type: 'application/gzip' });
      return Promise.resolve({
        ok: true as const,
        value: {
          fileName:
            input?.includeGit === false
              ? 'psb-project-backup-nogit.tar.gz'
              : 'psb-project-backup-fixture.tar.gz',
          bytes: blob.size,
          createdAt: '2026-10-18T00:00:00.000Z',
          blob,
        } satisfies BackupArchivePayload,
      });
    },
    restoreBackupInit: (input) => {
      if (input.bytes <= 0) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'empty-file' },
        });
      }
      const hasExisting = authState.projectInitialized !== false;
      if (hasExisting && input.confirmReplace !== true) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'confirm-replace-required' },
        });
      }
      restoreCounter += 1;
      const restoreId = `restore-${String(restoreCounter)}`;
      restoreSessions.set(restoreId, {
        fileName: input.fileName,
        confirmReplace: input.confirmReplace === true,
        chunks: 0,
      });
      return Promise.resolve({
        ok: true as const,
        value: {
          restoreId,
          chunkSize: input.chunkSize > 0 ? input.chunkSize : 4_194_304,
          maxConcurrency: 2,
        } satisfies BackupRestoreInitPayload,
      });
    },
    restoreBackupChunk: (restoreId, index, chunk) => {
      const session = restoreSessions.get(restoreId);
      if (session === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'restore-not-found' },
        });
      }
      session.chunks += 1;
      const bytes = chunk instanceof Blob ? chunk.size : chunk.byteLength;
      return Promise.resolve({ ok: true as const, value: { index, bytes } });
    },
    restoreBackupCommit: (restoreId, input) => {
      const session = restoreSessions.get(restoreId);
      if (session === undefined) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'restore-not-found' },
        });
      }
      const hasExisting = authState.projectInitialized !== false;
      if (hasExisting && input?.confirmReplace !== true) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'confirm-replace-required' },
        });
      }
      restoreSessions.delete(restoreId);
      authState = { ...authState, projectInitialized: true };
      revision += 1;
      return Promise.resolve({
        ok: true as const,
        value: {
          siteName: project.site.name,
          restoredFiles: 24,
          gitRestored: true,
          initializedGit: false,
          restoredAt: '2026-10-18T00:00:00.000Z',
        } satisfies BackupRestoreCommitPayload,
      });
    },
    timeline: () =>
      Promise.resolve({
        ok: true,
        value: {
          commits: [
            {
              id: 'a'.repeat(40),
              summary: '保存「潮汐之间」的封面',
              author: '林晚',
              date: '2026-10-18T21:30:00+08:00',
            },
            {
              id: 'b'.repeat(40),
              summary: '导入 12 张照片',
              author: '林晚',
              date: '2026-10-18T20:05:00+08:00',
            },
          ],
        },
      } satisfies ApiResult<TimelinePayload>),
    mcpPresets: () => {
      const isServer = authState.runtimeMode === 'server';
      const args = isServer ? ['mcp', '--root', '.'] : ['mcp', '--follow-active'];
      const jsonSnippet = `${JSON.stringify(
        {
          mcpServers: {
            'light-studio': {
              command: 'psb',
              args,
            },
          },
        },
        null,
        2,
      )}\n`;
      const vscodeSnippet = `${JSON.stringify(
        {
          servers: {
            'light-studio': {
              type: 'stdio',
              command: 'psb',
              args,
            },
          },
        },
        null,
        2,
      )}\n`;
      const tomlSnippet = `[mcp_servers."light-studio"]\ncommand = "psb"\nargs = ${JSON.stringify(args)}\n`;
      return Promise.resolve({
        ok: true as const,
        value: {
          runtimeMode: authState.runtimeMode,
          canAutoApply: !isServer,
          projectRoot: isServer ? null : 'C:/Users/demo/Pictures/linshui-site',
          siteName: project.site.name,
          serverName: 'light-studio',
          command: 'psb',
          args,
          env: {},
          cliCommand: 'psb mcp --root .',
          genericJson: jsonSnippet,
          clients: [
            {
              id: 'claude-desktop',
              format: 'json',
              configPath: isServer
                ? null
                : 'C:/Users/demo/AppData/Roaming/Claude/claude_desktop_config.json',
              exists: isServer ? null : true,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'cursor',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/.cursor/mcp.json',
              exists: isServer ? null : false,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'windsurf',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/.codeium/windsurf/mcp_config.json',
              exists: isServer ? null : false,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'codex',
              format: 'toml',
              configPath: isServer ? null : 'C:/Users/demo/.codex/config.toml',
              exists: isServer ? null : true,
              snippet: tomlSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'claude-code',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/.claude.json',
              exists: isServer ? null : false,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'antigravity',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/.gemini/antigravity/mcp_config.json',
              exists: isServer ? null : false,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'vscode',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/AppData/Roaming/Code/User/mcp.json',
              exists: isServer ? null : false,
              snippet: vscodeSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'trae',
              format: 'json',
              configPath: isServer ? null : 'C:/Users/demo/AppData/Roaming/Trae/User/mcp.json',
              exists: isServer ? null : false,
              snippet: jsonSnippet,
              canAutoApply: !isServer,
            },
            {
              id: 'cherry-studio',
              format: 'json',
              configPath: null,
              exists: null,
              snippet: jsonSnippet,
              canAutoApply: false,
            },
            {
              id: 'chatbox',
              format: 'json',
              configPath: null,
              exists: null,
              snippet: jsonSnippet,
              canAutoApply: false,
            },
            {
              id: 'jan',
              format: 'json',
              configPath: null,
              exists: null,
              snippet: jsonSnippet,
              canAutoApply: false,
            },
          ],
        } satisfies McpPresetsPayload,
      });
    },
    mcpApply: (clientId: McpClientId) => {
      if (authState.runtimeMode === 'server') {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          reason: 'desktop-only',
          precondition: { reason: 'desktop-only' },
        });
      }
      const paths: Readonly<
        Record<McpClientId, { readonly path: string | null; readonly existed: boolean }>
      > = {
        'claude-desktop': {
          path: 'C:/Users/demo/AppData/Roaming/Claude/claude_desktop_config.json',
          existed: true,
        },
        cursor: { path: 'C:/Users/demo/.cursor/mcp.json', existed: false },
        windsurf: { path: 'C:/Users/demo/.codeium/windsurf/mcp_config.json', existed: false },
        codex: { path: 'C:/Users/demo/.codex/config.toml', existed: true },
        'claude-code': { path: 'C:/Users/demo/.claude.json', existed: false },
        antigravity: {
          path: 'C:/Users/demo/.gemini/antigravity/mcp_config.json',
          existed: false,
        },
        vscode: { path: 'C:/Users/demo/AppData/Roaming/Code/User/mcp.json', existed: false },
        trae: { path: 'C:/Users/demo/AppData/Roaming/Trae/User/mcp.json', existed: false },
        'cherry-studio': { path: null, existed: false },
        chatbox: { path: null, existed: false },
        jan: { path: null, existed: false },
      };
      const target = paths[clientId];
      if (target.path === null) {
        return Promise.resolve({
          ok: false as const,
          errorKind: 'precondition' as const,
          precondition: { reason: 'manual-config-only' },
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: {
          clientId,
          configPath: target.path,
          backupPath: target.existed ? `${target.path}.2026-12-12.bak` : null,
          createdNew: !target.existed,
          serverName: 'light-studio',
          appliedAt: new Date().toISOString(),
        } satisfies McpApplyPayload,
      });
    },
    deployOverview() {
      return Promise.resolve({
        ok: true as const,
        value: {
          targets: { schemaVersion: 1 as const, targets: {} },
          ledger: { schemaVersion: 1 as const, updatedAt: null, latest: null, history: [] },
          snapshots: { snapshots: [], totalBytes: 0 },
        } satisfies DeployOverviewPayload,
      });
    },
    saveDeployTarget(target) {
      return Promise.resolve({
        ok: true as const,
        value: {
          targets: {
            schemaVersion: 1 as const,
            targets: { [target.platform]: target },
          },
        },
      });
    },
    deployTaskStatus(taskId) {
      return Promise.resolve({
        ok: false as const,
        errorKind: 'precondition' as const,
        precondition: { reason: 'not-found', target: taskId },
      });
    },
    clearDeploySnapshots() {
      return Promise.resolve({
        ok: true as const,
        value: { clearedCount: 0, freedBytes: 0 } satisfies DeployClearSnapshotsPayload,
      });
    },
    siteTemplates: () =>
      Promise.resolve({
        ok: true as const,
        value: { templates: [] } satisfies SiteTemplatesPayload,
      }),
    styleSwap: (input) => {
      if (input.mode === 'theme-only') {
        return Promise.resolve({
          ok: true as const,
          value: {
            snapshotId: fixtureId('SW'),
            mode: 'theme-only',
            fromFamilyId: project.site.styleFamily?.id ?? null,
            toFamilyId: project.site.styleFamily?.id ?? null,
            theme: { ...project.site.theme, ...input.theme },
          } satisfies StyleSwapPayload,
        });
      }
      if (input.mode === 'remap-blocks') {
        return Promise.resolve({
          ok: true as const,
          value: {
            snapshotId: fixtureId('SW'),
            mode: 'remap-blocks',
            fromFamilyId: project.site.styleFamily?.id ?? null,
            toFamilyId: input.targetFamilyId,
            updatedPageIds: [],
            remappedCount: 0,
            keptCount: 0,
            keptBlocks: [],
          } satisfies StyleSwapPayload,
        });
      }
      return Promise.resolve({
        ok: true as const,
        value: {
          snapshotId: fixtureId('SW'),
          mode: 'rebuild-starter',
          fromFamilyId: project.site.styleFamily?.id ?? null,
          toFamilyId: null,
          starterTemplateId: input.starterTemplateId,
          createdPageIds: [],
          archivedPageIds: [],
        } satisfies StyleSwapPayload,
      });
    },
    styleSwapSnapshot: () =>
      Promise.resolve({
        ok: true as const,
        value: { available: false } satisfies StyleSwapSnapshotPayload,
      }),
    styleSwapRestore: () =>
      Promise.resolve({
        ok: false as const,
        errorKind: 'precondition' as const,
        precondition: { reason: 'not-found', path: '.studio/last-style-swap.json' },
      } satisfies ApiResult<StyleSwapRestorePayload>),
  };
}

/** 夹具的图片字节：一张中性灰块的 SVG，宽高照素材元数据。 */
function fixtureImageBlob(width: number, height: number): Blob {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}">` +
    '<rect width="100%" height="100%" fill="#8b8b8b"/></svg>';
  return new Blob([svg], { type: 'image/svg+xml' });
}

/** 第一波设置页只改 `site.*`；其余 patch 键忽略（服务端才是校验权威）。 */ function applyPatch(
  current: ProjectView,
  patch: Readonly<Record<string, unknown>>,
): ProjectView {
  const nextSite = (patch as { site?: Partial<SiteView> }).site;
  const nextSettingsPatch = (patch as { settings?: Record<string, unknown> }).settings;
  const topDefaultLightbox = patch['defaultLightbox'];
  const topLocaleSwitcher = patch['localeSwitcher'];
  let nextSettings = current.settings;
  if (
    nextSettingsPatch !== undefined ||
    typeof topDefaultLightbox === 'boolean' ||
    'localeSwitcher' in patch
  ) {
    const resolvedLightbox =
      typeof nextSettingsPatch?.['defaultLightbox'] === 'boolean'
        ? nextSettingsPatch['defaultLightbox']
        : typeof topDefaultLightbox === 'boolean'
          ? topDefaultLightbox
          : current.settings.defaultLightbox;
    const rawSwitcher =
      nextSettingsPatch !== undefined && 'localeSwitcher' in nextSettingsPatch
        ? nextSettingsPatch['localeSwitcher']
        : 'localeSwitcher' in patch
          ? topLocaleSwitcher
          : current.settings.localeSwitcher;
    const resolvedLocaleSwitcher =
      rawSwitcher === null || rawSwitcher === undefined
        ? 'header-dropdown'
        : rawSwitcher === 'header-dropdown' ||
            rawSwitcher === 'header-inline' ||
            rawSwitcher === 'footer' ||
            rawSwitcher === 'hidden'
          ? rawSwitcher
          : current.settings.localeSwitcher;
    nextSettings = {
      ...current.settings,
      ...(nextSettingsPatch ?? {}),
      params:
        typeof nextSettingsPatch?.['params'] === 'object' && nextSettingsPatch['params'] !== null
          ? {
              ...current.settings.params,
              ...(nextSettingsPatch['params'] as { enabled?: boolean }),
            }
          : current.settings.params,
      ...(resolvedLightbox === undefined ? {} : { defaultLightbox: resolvedLightbox }),
      ...(resolvedLocaleSwitcher === undefined ? {} : { localeSwitcher: resolvedLocaleSwitcher }),
    };
  }
  if (nextSite === undefined) {
    return nextSettings === current.settings ? current : { ...current, settings: nextSettings };
  }
  const mergedTheme =
    nextSite.theme === undefined
      ? current.site.theme
      : { ...current.site.theme, ...nextSite.theme };
  const mergedLocales = nextSite.locales ?? current.site.locales;
  const nextAddresses: Record<string, Readonly<Record<string, string>>> = { ...current.addresses };
  for (const loc of mergedLocales) {
    if (nextAddresses[loc] === undefined) {
      nextAddresses[loc] = { [PAGE_HOME]: 'index' };
    }
  }
  return {
    ...current,
    settings: nextSettings,
    addresses: nextAddresses,
    site: {
      ...current.site,
      ...nextSite,
      ...(mergedTheme === undefined ? {} : { theme: mergedTheme }),
    },
  };
}

/**
 * 假检查报告：三条样例覆盖 error / warning 两级与三种 target（真实 code 与
 * params 键名照 diagnostics.md §6 抄，文案映射走 data/mapping.ts）。
 * save / publish 两级在 夹具里返回同一份（真实服务按 checks.md 分级）。
 */
function sampleCheck(): ApiResult<CheckPayload> {
  const diagnostics: CheckPayload['report']['diagnostics'] = [
    {
      code: 'work.cover_not_in_members',
      severity: 'error',
      params: { workId: WORK_COVER, coverAssetId: fixtureId('7F') },
      target: { kind: 'work', id: WORK_COVER },
      evidence: { path: 'content/works/cover.md', range: [12, 15] },
    },
    {
      code: 'page.nav_missing_translation',
      severity: 'warning',
      params: { navIndex: 1, locale: 'en', pageId: PAGE_GALLERY },
      target: { kind: 'project', id: 'project.json' },
    },
    {
      code: 'address.too_long',
      severity: 'error',
      params: {
        slug: 'spring-collection-2026-portrait-series-selection',
        length: 63,
        max: 60,
      },
      target: { kind: 'address', id: 'zh-CN:spring-collection-2026-portrait-series-selection' },
    },
  ];
  return { ok: true, value: { report: { diagnostics }, conclusions: [] } };
}
