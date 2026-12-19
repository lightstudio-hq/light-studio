// 包边界门禁（D-028 选型；规则编号见 docs/ARCHITECTURE.md §7.1 与
// docs/architecture/packages.md §3 的 F1–F9）。违规信息里必须带编号，方便回查。
//
// 用法：pnpm deps:check（= depcruise --config packages/.dependency-cruiser.js packages apps，从仓根跑，
// 所以规则里的路径是相对于仓根的 `packages/…` / `apps/…`）。
//
// F1–F4、F6、F7、F9 与「内部包必须声明依赖」「不许相对路径跨出本包」逐条写死在下面；
// F5（下层不得 import 上层）与 F8（import type + as unknown as 造出假边界）按矩阵生成：
//   - F5 的允许集合照 packages.md §3 分层表（冻结），见 F5_PACKAGES / F5_APPS；
//   - F8 的「已声明依赖」在配置加载时从 process.cwd() 下的 packages/*/package.json 与
//     apps/*/package.json 读出（depcruise 在巡航根执行：pnpm deps:check 从仓根跑，
//     负例测试里 cwd 是临时样本根；读不到 package.json 就按空集合处理）。
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** 13 个内部包（packages.md §1/§3 的冻结清单，按分层顺序排列）。 */
const PACKAGES = [
  'core-schema',
  'ui-tokens',
  'i18n',
  'media',
  'project-io',
  'git-service',
  'templates',
  'checks',
  'validation',
  'compose',
  'site-runtime',
  'skill-cli',
  'ui-kit',
];

/** 把包目录名转成正则片段：`-` 与 `.` 在正则里都有特殊含义，一律转义。 */
function escapeForRegExp(name) {
  return name.replace(/[-.]/g, '\\$&');
}

/**
 * 生成「命中这些内部包」的 to.path 正则：同时匹配解析后的 `packages/<name>/…` 路径与
 * 未解析（或经包名引入）的 `@psb/<name>`，两种形态都必须拦——单拦一种会被绕过去。
 */
function internalPackagePattern(dirs) {
  const alternation = dirs.map(escapeForRegExp).join('|');
  return `^(packages/(${alternation})/|@psb/(${alternation})(/|$))`;
}

/**
 * F5 分层矩阵（严格照 packages.md §3 分层表，`allowed` 只写它允许 import 的内部包）：
 * L0 `core-schema` / `ui-tokens` 无内部依赖；L0+ `i18n` 只允许 `core-schema`（ADR-0004）；
 * L1 `media` 只允许 L0；L2 `project-io` / `git-service` 只允许 L0；L3 `templates` 只允许 L0；
 * L4 `checks` 允许 L0、L3；L5 `validation` 允许 L0（含 L0+）、L2、L3、L4；
 * L6 `compose` 允许 L0、L2、L3；L7 `site-runtime` 允许 L0、L3、L6；
 * L8 `skill-cli` 允许 L0–L7；L9 `ui-kit` 只允许 `ui-tokens`（它不进入 L1–L8）。
 */
const F5_PACKAGES = [
  { dir: 'core-schema', layer: 'L0', allowed: [] },
  { dir: 'ui-tokens', layer: 'L0', allowed: [] },
  { dir: 'i18n', layer: 'L0+', allowed: ['core-schema'] },
  { dir: 'media', layer: 'L1', allowed: ['core-schema', 'ui-tokens'] },
  { dir: 'project-io', layer: 'L2', allowed: ['core-schema', 'ui-tokens'] },
  { dir: 'git-service', layer: 'L2', allowed: ['core-schema', 'ui-tokens'] },
  { dir: 'templates', layer: 'L3', allowed: ['core-schema', 'ui-tokens'] },
  { dir: 'checks', layer: 'L4', allowed: ['core-schema', 'ui-tokens', 'templates'] },
  {
    dir: 'validation',
    layer: 'L5',
    allowed: [
      'core-schema',
      'ui-tokens',
      'i18n',
      'project-io',
      'git-service',
      'templates',
      'checks',
    ],
  },
  {
    dir: 'compose',
    layer: 'L6',
    // ADR-0016 / D-071：media 是 L1，只取元数据与派生计划（readImageMeta / planVariants）；
    // i18n 是 L0+，ADR-0004 的允许消费方。
    allowed: [
      'core-schema',
      'ui-tokens',
      'i18n',
      'media',
      'project-io',
      'git-service',
      'templates',
    ],
  },
  {
    dir: 'site-runtime',
    layer: 'L7',
    // ADR-0016 / D-071：i18n 用于旧地址页/撤下页固定文案与 lang 回退（ADR-0004 允许）。
    allowed: ['core-schema', 'ui-tokens', 'i18n', 'templates', 'compose'],
  },
  {
    dir: 'skill-cli',
    layer: 'L8',
    allowed: [
      'core-schema',
      'ui-tokens',
      'i18n',
      'media',
      'project-io',
      'git-service',
      'templates',
      'checks',
      'validation',
      'compose',
      'site-runtime',
    ],
  },
  { dir: 'ui-kit', layer: 'L9', allowed: ['ui-tokens'] },
];

/**
 * apps 的两条 F5 规则（packages.md §3 最后一行）：`studio` 可以组装全部 13 包；
 * `site-runtime` 只到 L0/L3/L7。两个 app 互不 import 归 F2，不由这里管。
 */
const F5_APPS = [
  { dir: 'studio', allowed: PACKAGES },
  { dir: 'site-runtime', allowed: ['core-schema', 'ui-tokens', 'templates', 'site-runtime'] },
];

/**
 * F5：为每个来源 workspace 生成一条 forbidden 规则，`to` 是「不在允许集合、也不是自己」的
 * 内部包。只管包与包之间——`to` 不匹配 `apps/`，跨层 app 依赖是 F1/F2 的职责。
 */
function buildF5Rules() {
  const sources = [
    ...F5_PACKAGES.map((entry) => ({ ...entry, parent: 'packages' })),
    ...F5_APPS.map((entry) => ({ ...entry, parent: 'apps' })),
  ];
  const rules = [];

  for (const { parent, dir, layer, allowed } of sources) {
    const targets = PACKAGES.filter((pkg) => pkg !== dir && !allowed.includes(pkg));
    // `apps/studio` 允许全部 13 包，没有可禁止的目标，不生成永不命中的空规则。
    if (targets.length === 0) continue;

    const allowedText = allowed.length > 0 ? `只允许 ${allowed.join('、')}` : '不允许任何内部包';
    const isPackage = parent === 'packages';
    const subject = isPackage ? `${layer} ${dir}` : `apps/${dir}`;
    const tail = isPackage
      ? '不得 import 分层表之外或更上层的包；下层 import 上层是循环依赖的第一步，import type 也算边。'
      : '不得 import 允许集合之外的内部包；app 只在自己的发布边界里组装内核，越界依赖会把内核测试拖进宿主。';

    rules.push({
      name: isPackage ? `F5-${dir}-must-not-import-upward` : `F5-app-${dir}-must-not-import-upward`,
      comment: `F5：${subject} ${allowedText}，${tail}`,
      severity: 'error',
      from: { path: `^${parent}/${dir}/` },
      to: { path: internalPackagePattern(targets) },
    });
  }

  return rules;
}

/** 巡航根：depcruise 在巡航根执行，pnpm deps:check 从仓根跑，负例测试里 cwd 是临时样本根。 */
const cruiseRoot = process.cwd();

/** 列出巡航根下 packages/ 或 apps/ 的直接子目录（即 workspace 目录名，排序保证规则顺序稳定）。 */
function listWorkspaceDirs(parent) {
  try {
    return readdirSync(path.join(cruiseRoot, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    // 巡航根下没有该目录时按空集合处理（负例样本可能只造了 packages/）。
    return [];
  }
}

/** 读一个 workspace 的 package.json 里声明的内部包名；没有 package.json 时按空集合处理。 */
function readDeclaredPackages(parent, dir) {
  try {
    const manifest = JSON.parse(
      readFileSync(path.join(cruiseRoot, parent, dir, 'package.json'), 'utf8'),
    );
    const declared = new Set();
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (name.startsWith('@psb/')) {
          declared.add(name.slice('@psb/'.length));
        }
      }
    }
    return declared;
  } catch {
    // 没有 package.json（或读坏了）就是「什么都没声明」，让 F8 按最严处理。
    return new Set();
  }
}

/**
 * F8：`import type` + `as unknown as` 造出的「声明无依赖、运行时靠注入」假边界。
 *
 * dep-cruiser 读不到源码文本，直接匹配 `as unknown as` 做不到；但仓库开了
 * tsPreCompilationDeps: true，所以可检测的形态是「type-only 边指向一个没写进本 workspace
 * package.json 的内部包」——声明里没有它，运行时却要靠注入把值塞进来。目标只限 packages/*；
 * app 的越界归 F1/F2。
 */
function buildF8Rules() {
  const rules = [];

  for (const parent of ['packages', 'apps']) {
    for (const dir of listWorkspaceDirs(parent)) {
      const declared = readDeclaredPackages(parent, dir);
      // 只对 packages/* 排除自己；apps/* 的目标集合里没有它自己。
      const selfDir = parent === 'packages' ? dir : undefined;
      const targets = PACKAGES.filter((pkg) => pkg !== selfDir && !declared.has(pkg));
      if (targets.length === 0) continue;

      const isPackage = parent === 'packages';
      rules.push({
        name: `F8-${isPackage ? '' : 'app-'}${dir}-must-not-type-only-import-undeclared`,
        comment: `F8：${
          isPackage ? dir : `apps/${dir}`
        } 的 import type 只能指向它 package.json 里声明过的内部包（dependencies / devDependencies / peerDependencies），否则就是「声明无依赖、运行时靠注入」的假边界；类型边也算边，别用 import type + as unknown as 把运行时依赖藏起来。`,
        severity: 'error',
        from: { path: `^${parent}/${dir}/` },
        to: { dependencyTypes: ['type-only'], path: internalPackagePattern(targets) },
      });
    }
  }

  return rules;
}

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'F1-packages-must-not-import-apps',
      comment:
        'F1：packages/* 不得 import apps/*。包一旦依赖宿主就不可独立测试，「删掉界面层仍能跑全链路」当场失效。',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'F1-bare-app-specifier',
      comment:
        'F1：packages/* 不得用 workspace 包名直接引用 apps/*（即使它没声明在 dependencies 里）。',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^@psb/(studio|site-runtime-app)(/|$)' },
    },
    {
      name: 'F2-studio-must-not-import-site-runtime',
      comment:
        'F2：apps/studio 不得 import apps/site-runtime。访客站不该装工作台依赖，两个 app 的发布节奏也不该绑死。app 内部的自身 import（如 main.tsx → ui/bootstrap.tsx）不算。',
      severity: 'error',
      from: { path: '^apps/studio/' },
      to: { path: '^apps/site-runtime/' },
    },
    {
      name: 'F2-site-runtime-must-not-import-studio',
      comment:
        'F2 的另一半：apps/site-runtime 不得 import apps/studio。拆成两条是因为同一条规则会把 app 自己的模块当跨 app 引用（阶段 2 起 apps/studio 有内部拆分）。',
      severity: 'error',
      from: { path: '^apps/site-runtime/' },
      to: { path: '^apps/studio/' },
    },
    {
      name: 'F2-bare-app-specifier',
      comment: 'F2：两个 host 不得用包名互相引用（@psb/studio ↔ @psb/site-runtime-app）。',
      severity: 'error',
      from: { path: '^apps/(site-runtime|studio)/' },
      to: { path: '^@psb/(studio|site-runtime-app)(/|$)' },
    },
    {
      name: 'F3-ui-must-not-import-business',
      comment:
        'F3：ui-tokens / ui-kit 不得 import 业务包（含 core-schema，见 P-Q07：ui-kit 只吃自有 DiagnosisView）。',
      severity: 'error',
      from: { path: '^packages/ui-(tokens|kit)/' },
      to: {
        path: '^(packages/(core-schema|project-io|media|git-service|validation|compose|site-runtime|templates|checks|skill-cli)/|@psb/(core-schema|project-io|media|git-service|validation|compose|site-runtime|templates|checks|skill-cli)(/|$))',
      },
    },
    {
      name: 'F4-core-schema-must-not-import-internal-packages',
      comment:
        'F4：core-schema 不得 import 任何内部包。它一旦依赖别的包，Studio 前端就再也 import 不动这些类型。',
      severity: 'error',
      from: { path: '^packages/core-schema/' },
      to: { path: '^(packages/(?!core-schema/)|@psb/)' },
    },
    {
      name: 'F4-core-schema-must-have-no-node-builtins',
      comment: 'F4：core-schema 不许碰 Node 内置模块（没有 I/O），运行时依赖只允许 zod。',
      severity: 'error',
      from: { path: '^packages/core-schema/' },
      to: { dependencyTypes: ['core'] },
    },
    // F5：13 条包规则 + apps/site-runtime 一条（apps/studio 允许全部 13 包，无可禁止目标）。
    ...buildF5Rules(),
    {
      name: 'F6-checks-must-not-import-validation',
      comment:
        'F6：checks 不得 import validation。判定器认识引擎后，规则就无法在 Studio、运行时、测试三处各自单独跑。',
      severity: 'error',
      from: { path: '^packages/checks/' },
      to: { path: '^(packages/validation/|@psb/validation(/|$))' },
    },
    {
      name: 'F7-compose-must-not-import-upward',
      comment: 'F7：compose 不得 import site-runtime / validation（它是更下层的数据件）。',
      severity: 'error',
      from: { path: '^packages/compose/' },
      to: { path: '^(packages/(site-runtime|validation)/|@psb/(site-runtime|validation)(/|$))' },
    },
    {
      name: 'F7-project-io-must-not-import-compose',
      comment: 'F7：project-io 不得 import compose（读写层不该认识产物编排）。',
      severity: 'error',
      from: { path: '^packages/project-io/' },
      to: { path: '^(packages/compose/|@psb/compose(/|$))' },
    },
    {
      name: 'F7-media-must-not-import-compose',
      comment: 'F7：media 不得 import compose。',
      severity: 'error',
      from: { path: '^packages/media/' },
      to: { path: '^(packages/compose/|@psb/compose(/|$))' },
    },
    // F8：每个 workspace 一条（核心包与 app 都算），目标只限未声明过的 packages/*。
    ...buildF8Rules(),
    {
      name: 'F9-project-io-must-not-import-media',
      comment: 'F9：project-io 不得 import media（缩图属于 media，读写层只搬字节）。',
      severity: 'error',
      from: { path: '^packages/project-io/' },
      to: { path: '^(packages/media/|@psb/media(/|$))' },
    },
    {
      name: 'internal-imports-must-be-declared',
      comment:
        '内部包之间必须先写进 dependencies（workspace:*）再 import；解析不到就是没声明，别靠根目录的偶然可解析。',
      severity: 'error',
      from: { path: '^(packages|apps)/' },
      to: { couldNotResolve: true },
    },
    {
      name: 'no-relative-path-out-of-workspace',
      comment:
        '不许用 ../../../ 跨出本包 src 去碰别的 workspace（跨包一律走包名 + exports 白名单）；同包内相对导入放行。',
      severity: 'error',
      // $1 = packages|apps，$2 = 包名；同 workspace 内部的相对 import 是合法的，
      // 只有跨到别的 workspace 才算越界（否则一个包连第二个源文件都放不了）。
      from: { path: '^(packages|apps)/([^/]+)/' },
      to: {
        path: '^(packages|apps)/',
        pathNot: '^$1/$2/',
        dependencyTypes: ['local'],
      },
    },
  ],
  options: {
    // 契约要求：import type 也要算依赖（F5 的「type 也算边」与 F8 的检测面都靠这个兜住）。
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    // review-assets/<候选>/00-round-start/tracked-copy 是审查用的源码快照副本
    // （只读、永不构建）；preimages 是改动前的逐字节前像（r107 起按原扩展名保存）。
    // 两者里的跨包 import 都不代表产品依赖面；只排除这两层冻结证据，证据目录里的
    // 报告与脚本继续受检（W16 F1-02 修复批起）。
    exclude: {
      path: 'node_modules|/dist/|/dist-server/|/review-assets/[^/]+/00-round-start/tracked-copy/|/review-assets/[^/]+/preimages/|package\\.json$',
    },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      // `@psb/source` 必须排第一：它指向 `./src/index.ts`，是阶段 1 唯一能被解析到实体的条件
      // （`dist` 还不存在）。排在 import/types 后面会先命中不存在的 dist，等于没加（D-060）。
      conditionNames: ['@psb/source', 'import', 'types', 'node'],
    },
    reporterOptions: {
      dot: { collapsePattern: 'node_modules/(?:@[^/]+/[^/]+|[^/]+)' },
    },
  },
};
