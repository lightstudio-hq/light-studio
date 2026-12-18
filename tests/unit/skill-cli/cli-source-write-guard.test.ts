/**
 * W16 S7 P3 · CLI 源文件写入口（W03/W04）v1 只读防护（G01 审计矩阵 C12～C18，
 * ADR-0078 / D-227，data-model.md §11.3-5）。
 *
 * **证据层级：真实 CLI `main(argv, deps)` 入口实跑**。零产品模块 mock；真实文件、
 * 产品 `.lock`、`readProjectDocument` 读盘、真实 Git 仓库与 `commitChanges` 全链路
 * 都在。未起独立操作系统进程，因此「返回码」是 `main` 的返回值 + 信封 `exitCode`，
 * **不冒称已观测 OS 进程退出**。`makeDeps` 只注入时钟 / id / stdout（`newId` 直接计数，
 * 不从「无 value.id」反推零调用）。
 *
 * 覆盖 7 个写动作 / 15 个写子分支：每条都是合法 v1 项目上真正有效的请求（对象、
 * 素材、父子关系、页面、模块文件均真实存在，restore 备好已撤下实体，page 用非首页，
 * link 用能实际发生变化的输入），断言精确 `precondition / invalid-state` +
 * `path: project.json`、返回码与 `envelope.exitCode` 同为 2、无成功 value、`newId` 零调用；
 * 并用独立 root 做全树「文件路径 + 逐字节 + 目录集合」三层零副作用，显式断言原本没有的
 * `.trash/` / `.txn/` / `.gitignore` 不被创建，另保留预置 `.trash/manifest.json` 原字节。
 * 产品 `.lock` 的**正常临时取放单独记录**（等释放后再比快照），不称为「从未创建任何文件」。
 *
 * 真实临时 Git 仓库在夹具准备完成后建立基线（一次夹具基线提交），拒写后 HEAD、
 * `.git/index` 字节、工作区状态、提交数与日志保持；另覆盖 `--no-commit`。只读 Git
 * 查询统一带 `--no-optional-locks`，避免查询自身刷新 index 混淆观测。
 *
 * 分列记录：坏 JSON / 未来版本 / 合法 v2 按动作逐个观察**实际首先命中层**（删除两动作
 * 的 v2 引用预检查早于 versionGate，不按全族笼统描述；W16 F1-02 起 `content work create`
 * 与 `content collection create` 已在命令层定向放行合法 v2，见对应 describe 的分支说明）；
 * 不存在 ID / 坏业务输入另列
 * 优先级对照；解析层 usage / 非项目 / 他人 process 与 session 锁 / 自有 session 锁 /
 * `--wait` 保留既有优先级。content 与 link 各一路三相连续（同 root、同一保存的
 * argv/deps：自置产品锁 locked → 只释放自置锁后 v1 门带 path 拒 → 外部显式准备合法
 * v2 后重发仍被原有上游规则拒），升版是测试准备、原 v2 字节不被请求改动，
 * **不是并发竞态实测**。`content list` / `show` 与 `session status` 默认事实不因本片
 * 改成失败。正向算法回归在 cli-source-write-algorithm.test.ts（局部受控，另见其文件头）。
 */

import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join, relative, sep } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { main } from '../../../packages/skill-cli/src/main.js';
import {
  readFrontMatter,
  readPageDocuments,
  writeFrontMatter,
  writeProjectV2,
  writeTextAtomic,
} from '../../../packages/project-io/src/index.js';
import { freshDir, makeDeps, MINIMAL_FIXTURE, removeDir } from './helpers.js';

// —— 夹具实体 id（26 位大写 ULID）——
const WORK = '01JD8Q2W3X4Y5Z6A7B8C9D0E2G';
const WORK_HIDDEN = '01JD8Q2W3X4Y5Z6A7B8C9DWHH1';
/** 专供删除分支：真实存在、不被任何页面的 fixed/gallery 引用，故 delete 能走到写分支。 */
const WORK_SPARE = '01JD8Q2W3X4Y5Z6A7B8C9DSPR1';
const ASSET1 = '01JD8Q2W3X4Y5Z6A7B8C9D0E1F';
const ASSET2 = '01JD8Q2W3X4Y5Z6A7B8C9DASS2';
const HOME = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';
const PAGE_A = '01JD8Q2W3X4Y5Z6A7B8C9DPGA1';
const PAGE_HIDDEN = '01JD8Q2W3X4Y5Z6A7B8C9DPGH1';
const C_ROOT = '01JD8Q2W3X4Y5Z6A7B8C9DCR01';
const C_CHILD = '01JD8Q2W3X4Y5Z6A7B8C9DCR02';
const C_TARGET = '01JD8Q2W3X4Y5Z6A7B8C9DCR03';
const C_HIDDEN = '01JD8Q2W3X4Y5Z6A7B8C9DCR04';
const ABSENT = '01JD8Q2W3X4Y5Z6A7B8C9DFFFF';

const LEGACY_FAMILY = { id: 'legacy', version: '1.0.0', digest: '0'.repeat(64) };

interface Envelope {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly errorKind?: string;
  readonly value?: Record<string, unknown>;
  readonly precondition?: { readonly reason: string; readonly path?: string };
  readonly usage?: { readonly arg: string };
  readonly diagnostics?: readonly unknown[];
  readonly state?: { readonly found?: number; readonly supported?: number };
  readonly params?: { readonly reason?: string };
  readonly lock?: Record<string, unknown> | null;
}

interface Aux {
  readonly modulesFile: string;
}

interface GuardCase {
  readonly name: string;
  readonly argv: (root: string, aux: Aux) => readonly string[];
  /** 该分支预置 `.trash/manifest.json`（验证预置原字节不被改动）。 */
  readonly seedTrash?: boolean;
}

const FOREIGN_LOCK = {
  pid: 999_001,
  host: 'other-host',
  startedAt: '2026-10-18T00:00:00.000Z',
  appVersion: '0.0.0-test',
  mode: 'process',
} as const;

const OTHER_SESSION_LOCK = {
  pid: 999_002,
  host: 'other-host',
  startedAt: '2026-10-18T00:00:00.000Z',
  appVersion: '0.0.0-test',
  mode: 'session',
  sessionId: '01JD8Q2W3X4Y5Z6A7B8C9DPTHS',
} as const;

const MY_SESSION = '01JD8Q2W3X4Y5Z6A7B8C9DMYSE';

/** 只读 Git 查询：`--no-optional-locks` 阻止查询自身刷新 index。 */
function git(args: readonly string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'user.name=psb-test',
        '-c',
        'user.email=psb@test.local',
        ...args,
      ],
      { cwd, windowsHide: true },
      (error, stdout) =>
        error === null ? resolve(String(stdout)) : reject(new Error(error.message)),
    );
  });
}

/** 全树文件快照（相对 POSIX 路径 → 原始字节；排除 `.git` 元数据，另由 GitBaseline 固定）。 */
async function snapshotFiles(root: string): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile())
        out.set(relative(root, full).split(sep).join('/'), await readFile(full));
    }
  }
  await walk(root);
  return out;
}

/** 全树目录集合（排除 `.git`）。 */
async function snapshotDirs(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(relative(root, full).split(sep).join('/'));
        await walk(full);
      }
    }
  }
  await walk(root);
  return out.sort();
}

interface GitBaseline {
  readonly head: string;
  readonly count: string;
  readonly log: string;
  readonly status: string;
  readonly index: Buffer;
}

async function gitBaseline(root: string): Promise<GitBaseline> {
  return {
    head: (await git(['rev-parse', 'HEAD'], root)).trim(),
    count: (await git(['rev-list', '--count', 'HEAD'], root)).trim(),
    log: await git(['log', '--format=%H %s'], root),
    status: await git(['status', '--porcelain', '-uall'], root),
    index: await readFile(join(root, '.git', 'index')),
  };
}

function expectSameTree(a: Map<string, Buffer>, b: Map<string, Buffer>): void {
  const ak = [...a.keys()].sort();
  expect([...b.keys()].sort()).toEqual(ak);
  for (const k of ak) expect(b.get(k)?.equals(a.get(k) as Buffer) ?? false).toBe(true);
}

interface Snapshot {
  readonly files: Map<string, Buffer>;
  readonly dirs: string[];
  readonly git: GitBaseline;
}

async function fullSnapshot(root: string): Promise<Snapshot> {
  return {
    files: await snapshotFiles(root),
    dirs: await snapshotDirs(root),
    git: await gitBaseline(root),
  };
}

function expectSameSnapshot(a: Snapshot, b: Snapshot): void {
  expectSameTree(a.files, b.files);
  expect(b.dirs).toEqual(a.dirs);
  expect(b.git.head).toBe(a.git.head);
  expect(b.git.count).toBe(a.git.count);
  expect(b.git.log).toBe(a.git.log);
  expect(b.git.status).toBe(a.git.status);
  expect(b.git.index.equals(a.git.index)).toBe(true);
}

/** 产品 `.lock` 的正常取放是既有行为：等释放后再比快照，不把瞬态算作副作用。 */
async function waitForLockRelease(root: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    if (!existsSync(join(root, '.lock'))) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  expect(existsSync(join(root, '.lock'))).toBe(false);
}

function pageFront(id: string, withdrawn: boolean, withSources: boolean): string {
  const modules = withSources
    ? [
        'modules:',
        '  - type: catalog',
        '    entries: []',
        '  - type: gallery',
        '    title: 固定',
        '    source:',
        '      mode: fixed',
        `      workIds: [${WORK}]`,
        '  - type: section',
        '    title: 跟随',
        '    intro: {}',
        '    source:',
        '      mode: follow',
        `      collectionId: ${C_ROOT}`,
        '      includeDescendants: false',
      ].join('\n')
    : 'modules: []';
  return [
    '---',
    `id: ${id}`,
    'kind: custom',
    'parentId: null',
    'title: 临时页',
    'intro: {}',
    modules,
    'inNavigation: false',
    'order: 9',
    `withdrawn: ${withdrawn}`,
    '---',
    '',
    '正文。',
    '',
  ].join('\n');
}

function workFront(id: string, withdrawn: boolean): string {
  return [
    '---',
    `id: ${id}`,
    'kind: single',
    'title: 待取回作品',
    'text: {}',
    'customFields: []',
    'createdAt: 2026-10-18T00:00:00.000Z',
    `assetId: ${ASSET1}`,
    `withdrawn: ${withdrawn}`,
    '---',
    '',
    '正文。',
    '',
  ].join('\n');
}

/**
 * 独立 v1 root：复制 minimal 夹具后**直接写文件**准备实体（不经 CLI 写动作——那些
 * 动作正是本片要关的门），再 `git init` + 一次夹具基线提交。夹具准备属于获准测试准备，
 * 严禁提交本工程。
 */
async function prepareRoot(name: string, seedTrash = false): Promise<{ root: string; aux: Aux }> {
  const root = await freshDir(name);
  for (const entry of await readdir(MINIMAL_FIXTURE)) {
    await cp(join(MINIMAL_FIXTURE, entry), join(root, entry), { recursive: true });
  }

  // 两个真实素材（series 用），第二个沿用同一原件字节，仅 id 不同。
  const assets = JSON.parse(readFileSync(join(root, 'content', 'assets.json'), 'utf8')) as Record<
    string,
    unknown
  >[];
  const second = { ...assets[0], id: ASSET2 };
  await writeFile(
    join(root, 'content', 'assets.json'),
    JSON.stringify([...assets, second], null, 2) + '\n',
  );

  // 四个真实合集：父子关系、可挪入目标、已撤下合集。
  const collections = [
    { id: C_ROOT, parentId: null, name: '根合集', order: 0, workIds: [WORK] },
    { id: C_CHILD, parentId: C_ROOT, name: '子合集', order: 0, workIds: [] },
    { id: C_TARGET, parentId: null, name: '目标合集', order: 1, workIds: [] },
    { id: C_HIDDEN, parentId: null, name: '已撤下合集', order: 2, workIds: [], withdrawn: true },
  ];
  await writeFile(
    join(root, 'content', 'collections.json'),
    JSON.stringify(collections, null, 2) + '\n',
  );

  // 一个已撤下作品（restore work）、一个不被页面引用的可删作品（delete work）、
  // 两个非首页页面（hide/restore page、link nav/page）。
  await writeFile(
    join(root, 'content', 'works', `${WORK_HIDDEN}.md`),
    workFront(WORK_HIDDEN, true),
  );
  await writeFile(join(root, 'content', 'works', `${WORK_SPARE}.md`), workFront(WORK_SPARE, false));
  await writeFile(join(root, 'content', 'pages', `${PAGE_A}.md`), pageFront(PAGE_A, false, true));
  await writeFile(
    join(root, 'content', 'pages', `${PAGE_HIDDEN}.md`),
    pageFront(PAGE_HIDDEN, true, false),
  );

  // link --page 的 --modules 文件：长度 = PAGE_A 中带 source 的模块数（2）。
  const modulesFile = join(await freshDir(`${name}-modules`), 'modules.json');
  await writeFile(
    modulesFile,
    JSON.stringify([
      { source: { mode: 'fixed', workIds: [WORK] } },
      { source: { mode: 'follow', collectionId: C_TARGET, includeDescendants: false } },
    ]),
    'utf8',
  );

  if (seedTrash) {
    await mkdir(join(root, '.trash'), { recursive: true });
    await writeFile(join(root, '.trash', 'manifest.json'), '[]\n', 'utf8');
  }

  await git(['init', '--quiet'], root);
  await git(['add', '-A'], root);
  await git(['commit', '--quiet', '-m', 'fixture baseline'], root);
  return { root, aux: { modulesFile } };
}

const roots: string[] = [];
afterAll(async () => {
  for (const dir of roots.splice(0)) await removeDir(dir);
});

interface RunResult {
  readonly code: number;
  readonly envelope: Envelope;
  readonly newIdCalls: number;
  readonly raw: string;
}

/** 保存的 argv/deps 可连续重发：返回本次 stdout 那一段 JSON。 */
async function runMain(
  argv: readonly string[],
  root: string,
  depsOverride: ReturnType<typeof makeDeps>['deps'] | undefined = undefined,
): Promise<RunResult> {
  let newIdCalls = 0;
  const fixedId = '01JD8Q2W3X4Y5Z6A7B8C9DNEW1';
  const made = makeDeps(root, {
    newId: () => {
      newIdCalls += 1;
      return fixedId;
    },
  });
  const deps =
    depsOverride === undefined
      ? made.deps
      : { ...made.deps, ...depsOverride, newId: made.deps.newId };
  const code = await main([...argv], deps);
  const raw = made.out.join('');
  return { code, envelope: JSON.parse(raw) as Envelope, newIdCalls, raw };
}

function expectGateRejection(result: RunResult): void {
  expect(result.code).toBe(2);
  expect(result.envelope.ok).toBe(false);
  expect(result.envelope.errorKind).toBe('precondition');
  expect(result.envelope.exitCode).toBe(2);
  expect(result.envelope.precondition).toEqual({ reason: 'invalid-state', path: 'project.json' });
  expect(result.envelope.value).toBeUndefined();
  expect(result.envelope.diagnostics).toEqual([]);
  expect(result.newIdCalls).toBe(0);
}

async function upgradePagesToV2(root: string): Promise<void> {
  const docs = await readPageDocuments(root);
  for (const doc of docs) {
    if (doc.kind !== 'v1') {
      continue;
    }
    const { modules: _ignored, ...rest } = doc.value;
    void _ignored;
    await writeTextAtomic(
      doc.path,
      writeFrontMatter(
        {
          ...rest,
          layout: {
            mode: 'blocks',
            blocks: [],
            chrome: { navigation: 'auto', footer: 'auto' },
          },
        },
        doc.body,
      ),
    );
  }
}

/** 合法 v2 项目文档（与模板片同源形状；`site.styleFamily` 是 ProjectV2Schema 必填）。 */
function v2Document(name: string): Parameters<typeof writeProjectV2>[1] {
  return {
    schemaVersion: 2,
    site: {
      name,
      author: 'test',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN'],
      styleFamily: LEGACY_FAMILY,
      favicon: null,
      footer: { 'zh-CN': '' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [{ pageId: HOME, label: {}, order: 0 }],
    addresses: { 'zh-CN': {} },
  };
}

// —— 15 个写子分支：每名一条，全部是「旧实现下能走到写分支」的有效请求 ——
const CASES: readonly GuardCase[] = [
  {
    name: 'W03-1a content work create single',
    argv: (r) => [
      'content',
      'work',
      'create',
      '--root',
      r,
      '--collection',
      C_ROOT,
      '--assets',
      ASSET1,
    ],
  },
  {
    name: 'W03-1b content work create series',
    argv: (r) => [
      'content',
      'work',
      'create',
      '--root',
      r,
      '--collection',
      C_ROOT,
      '--assets',
      `${ASSET1},${ASSET2}`,
    ],
  },
  {
    name: 'W03-2 content work delete',
    argv: (r) => ['content', 'work', 'delete', '--root', r, '--id', WORK_SPARE],
    seedTrash: true,
  },
  {
    name: 'W03-3 content collection create',
    argv: (r) => ['content', 'collection', 'create', '--root', r, '--parent', C_ROOT],
  },
  {
    name: 'W03-4 content collection delete',
    argv: (r) => ['content', 'collection', 'delete', '--root', r, '--id', C_TARGET],
    seedTrash: true,
  },
  {
    name: 'W03-5a content hide work',
    argv: (r) => ['content', 'hide', '--root', r, '--type', 'work', '--id', WORK],
  },
  {
    name: 'W03-5b content hide collection',
    argv: (r) => ['content', 'hide', '--root', r, '--type', 'collection', '--id', C_ROOT],
  },
  {
    name: 'W03-5c content hide page（非首页）',
    argv: (r) => ['content', 'hide', '--root', r, '--type', 'page', '--id', PAGE_A],
  },
  {
    name: 'W03-6a content restore work（准备已撤下）',
    argv: (r) => ['content', 'restore', '--root', r, '--type', 'work', '--id', WORK_HIDDEN],
  },
  {
    name: 'W03-6b content restore collection（准备已撤下）',
    argv: (r) => ['content', 'restore', '--root', r, '--type', 'collection', '--id', C_HIDDEN],
  },
  {
    name: 'W03-6c content restore page（准备已撤下、非首页）',
    argv: (r) => ['content', 'restore', '--root', r, '--type', 'page', '--id', PAGE_HIDDEN],
  },
  {
    name: 'W04-1 link set --work（真实变化 C_ROOT → C_TARGET）',
    argv: (r) => ['link', 'set', '--root', r, '--work', WORK, '--collection', C_TARGET],
  },
  {
    name: 'W04-2 link set --collection（省略 --parent 提到最外层）',
    argv: (r) => ['link', 'set', '--root', r, '--collection', C_CHILD],
  },
  {
    name: 'W04-3 link set --nav（空槽 2、页面存在且不在导航）',
    argv: (r) => ['link', 'set', '--root', r, '--nav', '--page', PAGE_A, '--slot', '2'],
  },
  {
    name: 'W04-4 link set --page（模块文件存在且长度匹配）',
    argv: (r, a) => ['link', 'set', '--root', r, '--page', PAGE_A, '--modules', a.modulesFile],
  },
];

describe('W03/W04 真实 CLI main 入口：15 个合法 v1 写分支一律拒写且零副作用', () => {
  for (const testCase of CASES) {
    it(
      testCase.name,
      async () => {
        const { root, aux } = await prepareRoot(
          `guard-${CASES.indexOf(testCase)}-${testCase.seedTrash === true ? 'trash' : 'clean'}`,
          testCase.seedTrash === true,
        );
        roots.push(root);
        const before = await fullSnapshot(root);
        const result = await runMain(testCase.argv(root, aux), root);
        expectGateRejection(result);
        await waitForLockRelease(root);
        const after = await fullSnapshot(root);
        expectSameSnapshot(before, after);
        if (testCase.seedTrash !== true) {
          expect(existsSync(join(root, '.trash'))).toBe(false);
          expect(existsSync(join(root, '.trash', 'manifest.json'))).toBe(false);
        } else {
          expect((await readFile(join(root, '.trash', 'manifest.json'))).toString('utf8')).toBe(
            '[]\n',
          );
        }
        expect(existsSync(join(root, '.txn'))).toBe(false);
        expect(existsSync(join(root, '.gitignore'))).toBe(false);
        expect(existsSync(join(root, 'content', 'works', WORK + '.md'))).toBe(true);
        expect(existsSync(join(root, 'content', 'pages', PAGE_A + '.md'))).toBe(true);
      },
      30_000,
    );
  }
});

describe('目录集合与 --no-commit、预置清单的独立对照', () => {
  it('独立 root：原本没有 .trash / .txn / .gitignore，拒写后文件与目录集合零变化', async () => {
    const { root } = await prepareRoot('guard-dirs-absent');
    roots.push(root);
    expect(existsSync(join(root, '.trash'))).toBe(false);
    expect(existsSync(join(root, '.txn'))).toBe(false);
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
    const filesBefore = await snapshotFiles(root);
    const dirsBefore = await snapshotDirs(root);
    const result = await runMain(
      ['content', 'work', 'delete', '--root', root, '--id', WORK_SPARE],
      root,
    );
    expectGateRejection(result);
    await waitForLockRelease(root);
    expectSameTree(filesBefore, await snapshotFiles(root));
    expect(await snapshotDirs(root)).toEqual(dirsBefore);
    expect(existsSync(join(root, '.trash'))).toBe(false);
    expect(existsSync(join(root, '.txn'))).toBe(false);
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
  }, 30_000);

  it('预置 .trash/manifest.json 原字节保持，已有目录与原实体不被改动', async () => {
    const { root } = await prepareRoot('guard-preset-manifest', true);
    roots.push(root);
    const manifestBefore = await readFile(join(root, '.trash', 'manifest.json'));
    const before = await fullSnapshot(root);
    const result = await runMain(
      ['content', 'collection', 'delete', '--root', root, '--id', C_TARGET],
      root,
    );
    expectGateRejection(result);
    await waitForLockRelease(root);
    expectSameSnapshot(before, await fullSnapshot(root));
    expect((await readFile(join(root, '.trash', 'manifest.json'))).equals(manifestBefore)).toBe(
      true,
    );
  }, 30_000);

  it('--no-commit 不成为绕过门的方法：两路仍拒写且 Git 基线不变', async () => {
    const { root } = await prepareRoot('guard-no-commit');
    roots.push(root);
    const before = await fullSnapshot(root);
    const first = await runMain(
      [
        'content',
        'work',
        'create',
        '--root',
        root,
        '--collection',
        C_ROOT,
        '--assets',
        ASSET1,
        '--no-commit',
      ],
      root,
    );
    expectGateRejection(first);
    await waitForLockRelease(root);
    expectSameSnapshot(before, await fullSnapshot(root));
    const second = await runMain(
      ['link', 'set', '--root', root, '--work', WORK, '--collection', C_TARGET, '--no-commit'],
      root,
    );
    expectGateRejection(second);
    await waitForLockRelease(root);
    expectSameSnapshot(before, await fullSnapshot(root));
  }, 30_000);
});

/** 每个动作的 argv（用于坏 JSON / 未来版本 / 合法 v2 逐动作观察）。 */
const ACTION_ARGV: readonly {
  readonly name: string;
  readonly argv: (r: string, a: Aux) => readonly string[];
}[] = [
  {
    name: 'work create',
    argv: (r) => [
      'content',
      'work',
      'create',
      '--root',
      r,
      '--collection',
      C_ROOT,
      '--assets',
      ASSET1,
    ],
  },
  {
    name: 'work delete',
    argv: (r) => ['content', 'work', 'delete', '--root', r, '--id', WORK_SPARE],
  },
  { name: 'collection create', argv: (r) => ['content', 'collection', 'create', '--root', r] },
  {
    name: 'collection delete',
    argv: (r) => ['content', 'collection', 'delete', '--root', r, '--id', C_TARGET],
  },
  { name: 'hide', argv: (r) => ['content', 'hide', '--root', r, '--type', 'work', '--id', WORK] },
  {
    name: 'restore',
    argv: (r) => ['content', 'restore', '--root', r, '--type', 'work', '--id', WORK_HIDDEN],
  },
  {
    name: 'link set',
    argv: (r) => ['link', 'set', '--root', r, '--work', WORK, '--collection', C_TARGET],
  },
];

describe('坏 JSON / 未来版本 / 合法 v2：逐动作记录实际首先命中层（不冒称进入新门）', () => {
  for (const action of ACTION_ARGV) {
    it(`${action.name}：坏 project.json`, async () => {
      const { root, aux } = await prepareRoot(`guard-badjson-${ACTION_ARGV.indexOf(action)}`);
      roots.push(root);
      await writeFile(join(root, 'project.json'), '{ "schemaVersion": ', 'utf8');
      const result = await runMain(action.argv(root, aux), root);
      // 坏 JSON 下 readSchemaVersion 返回 null：versionGate / isBlockProject /
      // isProjectRoot / withWriteLock 的既有顺序全部放行；锁内门才是首个读取
      // project.json 正文的业务步骤，readProjectDocument 抛 ProjectFileError →
      // ioFailureOf → env / io-error（退出码 4）。七动作在此层一致，逐动作分别实跑。
      expect(result.code).toBe(4);
      expect(result.envelope).toMatchObject({
        ok: false,
        errorKind: 'env',
        exitCode: 4,
        params: { reason: 'io-error' },
      });
      expect(result.envelope.value).toBeUndefined();
      expect(result.newIdCalls).toBe(0);
    }, 30_000);

    it(`${action.name}：未来版本 schemaVersion=3`, async () => {
      const { root, aux } = await prepareRoot(`guard-future-${ACTION_ARGV.indexOf(action)}`);
      roots.push(root);
      const parsed = JSON.parse(readFileSync(join(root, 'project.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      await writeFile(
        join(root, 'project.json'),
        JSON.stringify({ ...parsed, schemaVersion: 3 }),
        'utf8',
      );
      const result = await runMain(action.argv(root, aux), root);
      // Track 1B 起七个写动作均在命令层支持 v2（supported = 2），拒绝 schemaVersion = 3。
      expect(result.code).toBe(6);
      expect(result.envelope).toMatchObject({
        ok: false,
        errorKind: 'version',
        exitCode: 6,
        state: { found: 3, supported: 2 },
      });
      expect(result.envelope.value).toBeUndefined();
    }, 30_000);

    it(`${action.name}：合法 v2（外部显式准备，原字节不被请求改动）`, async () => {
      const { root, aux } = await prepareRoot(`guard-v2-${ACTION_ARGV.indexOf(action)}`, true);
      roots.push(root);
      await writeProjectV2(root, v2Document(`guard-v2-${ACTION_ARGV.indexOf(action)}`));
      await upgradePagesToV2(root);
      await git(['add', '-A'], root);
      await git(['commit', '--quiet', '-m', 'upgrade fixture to v2'], root);
      const v2Bytes = await readFile(join(root, 'project.json'));
      const result = await runMain(action.argv(root, aux), root);
      expect(result.code).toBe(0);
      expect(result.envelope).toMatchObject({ ok: true, exitCode: 0 });

      if (action.name === 'work create' || action.name === 'collection create') {
        expect(result.newIdCalls).toBe(1);
        const created = String(result.envelope.value?.['id']);
        if (action.name === 'work create') {
          expect(existsSync(join(root, 'content', 'works', `${created}.md`))).toBe(true);
          const collections = JSON.parse(
            readFileSync(join(root, 'content', 'collections.json'), 'utf8'),
          ) as { id: string; workIds: string[] }[];
          expect(collections.find((entry) => entry.id === C_ROOT)?.workIds).toContain(created);
        } else {
          const collections = JSON.parse(
            readFileSync(join(root, 'content', 'collections.json'), 'utf8'),
          ) as { id: string }[];
          expect(collections.some((entry) => entry.id === created)).toBe(true);
        }
      } else if (action.name === 'work delete') {
        expect(existsSync(join(root, 'content', 'works', `${WORK_SPARE}.md`))).toBe(false);
        expect(existsSync(join(root, '.trash', 'content', 'works', `${WORK_SPARE}.md`))).toBe(true);
      } else if (action.name === 'collection delete') {
        expect(existsSync(join(root, '.trash', 'content', 'collections', `${C_TARGET}.json`))).toBe(
          true,
        );
      } else if (action.name === 'hide') {
        const front = readFrontMatter(
          readFileSync(join(root, 'content', 'works', `${WORK}.md`), 'utf8'),
        ) as Record<string, unknown>;
        expect(front['withdrawn']).toBe(true);
      } else if (action.name === 'restore') {
        const front = readFrontMatter(
          readFileSync(join(root, 'content', 'works', `${WORK_HIDDEN}.md`), 'utf8'),
        ) as Record<string, unknown>;
        expect(front['withdrawn']).toBe(false);
      } else if (action.name === 'link set') {
        const collections = JSON.parse(
          readFileSync(join(root, 'content', 'collections.json'), 'utf8'),
        ) as { id: string; workIds: string[] }[];
        expect(collections.find((entry) => entry.id === C_TARGET)?.workIds).toContain(WORK);
      }
      // 写入目标不包含 project.json：原字节不动。
      expect((await readFile(join(root, 'project.json'))).equals(v2Bytes)).toBe(true);
    }, 30_000);
  }
});

describe('合法 v2 下删除两动作的 isBlockProject 预检查早于 versionGate（实测对照）', () => {
  it('损坏的 work 文件让两个删除动作在预检查层被拒；collection create 同样被严格读盘拒（与 work create 同口径）', async () => {
    const { root } = await prepareRoot('guard-v2-precheck');
    roots.push(root);
    await writeProjectV2(root, v2Document('guard-v2-precheck'));
    // 预检查分支里的 loadContentTolerant(skipPages:true) 会对不可解析的 frontmatter
    // 累积 issue；这是测试准备（直接写文件），不经任何被门的 CLI 写动作。
    await writeFile(join(root, 'content', 'works', `${ABSENT}.md`), '这不是 frontmatter\n', 'utf8');

    // 返修 Stage A：`collection create` 的 v2 分支改走与 `work create` 同源的严格读盘
    // （loadBlockContent，includePages:false），坏 work 文件也在其校验范围 → schema/2。
    // 本夹具下拒绝发生在写盘与提交之前；「F1-02 放行合法 v2 成功建合集」的正路径
    // 对照在上面按动作参数化的 `合法 v2（外部显式准备，原字节不被请求改动）` 用例里。
    const control = await runMain(['content', 'collection', 'create', '--root', root], root);
    expect(control.code).toBe(2);
    expect(control.envelope).toMatchObject({ ok: false, errorKind: 'schema', exitCode: 2 });
    expect(control.newIdCalls).toBe(0);
    await waitForLockRelease(root);

    for (const argv of [
      ['content', 'work', 'delete', '--root', root, '--id', WORK_SPARE],
      ['content', 'collection', 'delete', '--root', root, '--id', C_TARGET],
    ]) {
      const result = await runMain(argv, root);
      expect(result.envelope.ok).toBe(false);
      // 不是上游 version/6：证明删除两动作先经过 content.ts:507 的预检查层。
      expect(result.code).not.toBe(6);
      expect(result.envelope.errorKind).not.toBe('version');
      expect(result.envelope.value).toBeUndefined();
      await waitForLockRelease(root);
    }
  }, 30_000);
});

describe('既有优先级：解析层 / 非项目 / 他人锁 / 自有 session 锁 / --wait', () => {
  it('解析层 usage 仍先于新门；首页 usage 与 page 不存在 not-found（锁外）仍保留', async () => {
    const { root } = await prepareRoot('guard-priority-usage');
    roots.push(root);
    const missingId = await runMain(['content', 'work', 'delete', '--root', root], root);
    expect(missingId.code).toBe(2);
    expect(missingId.envelope.errorKind).toBe('usage');
    expect(missingId.envelope.usage?.arg).toBe('--id');

    const home = await runMain(
      ['content', 'hide', '--root', root, '--type', 'page', '--id', HOME],
      root,
    );
    expect(home.code).toBe(2);
    expect(home.envelope.errorKind).toBe('usage');

    const ghostPage = await runMain(
      ['content', 'restore', '--root', root, '--type', 'page', '--id', ABSENT],
      root,
    );
    expect(ghostPage.code).toBe(2);
    expect(ghostPage.envelope.precondition).toEqual({
      reason: 'not-found',
      path: `content/pages/${ABSENT}.md`,
    });
  }, 30_000);

  it('非项目 root → not-a-project（锁外），不进入新门', async () => {
    const dir = await freshDir('guard-not-a-project');
    roots.push(dir);
    const result = await runMain(['content', 'collection', 'create', '--root', dir], dir);
    expect(result.code).toBe(2);
    expect(result.envelope.precondition?.reason).toBe('not-a-project');
  }, 30_000);

  it('他人 process 锁在场 → locked/3，锁字节原样，不进入新门', async () => {
    const { root } = await prepareRoot('guard-foreign-process');
    roots.push(root);
    const lockText = `${JSON.stringify(FOREIGN_LOCK)}\n`;
    await writeTextAtomic(join(root, '.lock'), lockText);
    const result = await runMain(
      ['content', 'work', 'create', '--root', root, '--collection', C_ROOT, '--assets', ASSET1],
      root,
    );
    expect(result.code).toBe(3);
    expect(result.envelope.errorKind).toBe('locked');
    expect(result.envelope.lock?.['pid']).toBe(FOREIGN_LOCK.pid);
    expect(readFileSync(join(root, '.lock'), 'utf8')).toBe(lockText);
  }, 30_000);

  it('他人 session 锁在场 → locked/3，锁字节原样；未退出的锁不当作无副作用', async () => {
    const { root } = await prepareRoot('guard-foreign-session');
    roots.push(root);
    const lockText = `${JSON.stringify(OTHER_SESSION_LOCK)}\n`;
    await writeTextAtomic(join(root, '.lock'), lockText);
    const result = await runMain(
      ['link', 'set', '--root', root, '--work', WORK, '--collection', C_TARGET],
      root,
    );
    expect(result.code).toBe(3);
    expect(result.envelope.errorKind).toBe('locked');
    expect(readFileSync(join(root, '.lock'), 'utf8')).toBe(lockText);
  }, 30_000);

  it('自有 session 锁放行锁层 → 新门仍拒 v1（门在锁内，locked 优先级不变）', async () => {
    const { root } = await prepareRoot('guard-own-session');
    roots.push(root);
    const own = { ...OTHER_SESSION_LOCK, sessionId: MY_SESSION, pid: 999_003 };
    await writeTextAtomic(join(root, '.lock'), `${JSON.stringify(own)}\n`);
    const result = await runMain(
      ['content', 'hide', '--root', root, '--type', 'work', '--id', WORK, '--session', MY_SESSION],
      root,
    );
    expectGateRejection(result);
    expect(readFileSync(join(root, '.lock'), 'utf8')).toBe(`${JSON.stringify(own)}\n`);
  }, 30_000);

  it('--wait 等待后锁仍在场 → locked/3，锁字节原样（不删改他人锁）', async () => {
    const { root } = await prepareRoot('guard-wait');
    roots.push(root);
    const lockText = `${JSON.stringify(FOREIGN_LOCK)}\n`;
    await writeTextAtomic(join(root, '.lock'), lockText);
    const result = await runMain(
      ['content', 'collection', 'create', '--root', root, '--wait', '1'],
      root,
    );
    expect(result.code).toBe(3);
    expect(result.envelope.errorKind).toBe('locked');
    expect(readFileSync(join(root, '.lock'), 'utf8')).toBe(lockText);
  }, 30_000);
});

describe('不存在 ID / 坏业务输入：优先级对照（不用来假证明版本门）', () => {
  it('四条无效输入在新门后由「业务拒绝」转为「门先拒」，与 15 条合法请求分列', async () => {
    const { root, aux } = await prepareRoot('guard-invalid-inputs');
    roots.push(root);
    const badFile = join(await freshDir('guard-invalid-modules'), 'modules.json');
    await writeFile(
      badFile,
      JSON.stringify([{ source: { mode: 'fixed', workIds: [WORK] }, extra: 1 }]),
      'utf8',
    );
    const inputs = [
      ['content', 'work', 'create', '--root', root, '--collection', ABSENT, '--assets', ASSET1],
      ['content', 'work', 'delete', '--root', root, '--id', ABSENT],
      ['link', 'set', '--root', root, '--nav', '--page', ABSENT, '--slot', '1'],
      ['link', 'set', '--root', root, '--page', PAGE_A, '--modules', badFile],
    ];
    for (const argv of inputs) {
      const result = await runMain(argv, root);
      expectGateRejection(result);
      await waitForLockRelease(root);
    }
    void aux;
  }, 30_000);
});

describe('同一保存的 argv/deps 三相连续（content 一路 + link 一路；不是并发竞态实测）', () => {
  const phases = [
    {
      name: 'content work create',
      argv: (r: string) => [
        'content',
        'work',
        'create',
        '--root',
        r,
        '--collection',
        C_ROOT,
        '--assets',
        ASSET1,
      ],
    },
    {
      name: 'link set --work',
      argv: (r: string) => ['link', 'set', '--root', r, '--work', WORK, '--collection', C_TARGET],
    },
  ] as const;

  for (const phase of phases) {
    it(
      phase.name,
      async () => {
        const { root } = await prepareRoot(`guard-tri-${phases.indexOf(phase)}`);
        roots.push(root);
        const argv = phase.argv(root);
        let newIdCalls = 0;
        const made = makeDeps(root, {
          newId: () => {
            newIdCalls += 1;
            return '01JD8Q2W3X4Y5Z6A7B8C9DNEW1';
          },
        });
        const deps = made.deps;
        const parse = (from: number): Envelope =>
          JSON.parse(made.out.slice(from).join('')) as Envelope;

        // 相 1：测试自置一把产品 process 锁（pid 非本进程），locked 且锁字节原样。
        const lockText = `${JSON.stringify(FOREIGN_LOCK)}\n`;
        await writeTextAtomic(join(root, '.lock'), lockText);
        const at1 = made.out.length;
        const code1 = await main([...argv], deps);
        const env1 = parse(at1);
        expect(code1).toBe(3);
        expect(env1).toMatchObject({ ok: false, errorKind: 'locked', exitCode: 3 });
        expect(readFileSync(join(root, '.lock'), 'utf8')).toBe(lockText);

        // 相 2：只释放自置锁，v1 被新门带 path 拒；同一 argv/deps，不重新准备。
        await rm(join(root, '.lock'));
        const at2 = made.out.length;
        const code2 = await main([...argv], deps);
        const env2 = parse(at2);
        expect(code2).toBe(2);
        expect(env2).toMatchObject({
          ok: false,
          errorKind: 'precondition',
          exitCode: 2,
          precondition: { reason: 'invalid-state', path: 'project.json' },
        });
        expect(newIdCalls).toBe(0);
        await waitForLockRelease(root);

        // 相 3：外部显式准备合法 v2（测试准备，不重新 open），重发同一 argv。
        await writeProjectV2(root, v2Document(`guard-tri-${phases.indexOf(phase)}`));
        await upgradePagesToV2(root);
        await git(['add', '-A'], root);
        await git(['commit', '--quiet', '-m', 'upgrade tri fixture to v2'], root);
        const v2Bytes = await readFile(join(root, 'project.json'));
        const at3 = made.out.length;
        const code3 = await main([...argv], deps);
        const env3 = parse(at3);
        if (phase.name === 'content work create') {
          expect(code3).toBe(0);
          expect(env3).toMatchObject({ ok: true, exitCode: 0 });
          expect(newIdCalls).toBe(1);
          const created = String(env3.value?.['id']);
          expect(existsSync(join(root, 'content', 'works', `${created}.md`))).toBe(true);
          const collections = JSON.parse(
            readFileSync(join(root, 'content', 'collections.json'), 'utf8'),
          ) as { id: string; workIds: string[] }[];
          expect(collections.find((entry) => entry.id === C_ROOT)?.workIds).toContain(created);
          expect((await readFile(join(root, 'project.json'))).equals(v2Bytes)).toBe(true);
          return;
        }
        // Track 1B 起 link set --work 同样已在命令层放行合法 v2。
        expect(code3).toBe(0);
        expect(env3).toMatchObject({ ok: true, exitCode: 0 });
        const collections = JSON.parse(
          readFileSync(join(root, 'content', 'collections.json'), 'utf8'),
        ) as { id: string; workIds: string[] }[];
        expect(collections.find((entry) => entry.id === C_TARGET)?.workIds).toContain(WORK);
        expect((await readFile(join(root, 'project.json'))).equals(v2Bytes)).toBe(true);
        expect(newIdCalls).toBe(0);
      },
      30_000,
    );
  }
});

describe('只读回归：不为只读测试开写权限', () => {
  it('content list / show 在 v1 仍可用；session status 默认事实陈述不因本片改成失败', async () => {
    const { root } = await prepareRoot('guard-readonly-regression');
    roots.push(root);
    const list = await runMain(['content', 'list', '--root', root], root);
    expect(list.code).toBe(0);
    expect(list.envelope.ok).toBe(true);
    const show = await runMain(
      ['content', 'show', '--root', root, '--type', 'work', '--id', WORK],
      root,
    );
    expect(show.code).toBe(0);
    expect(show.envelope.ok).toBe(true);
    const status = await runMain(['session', 'status', '--root', root], root);
    expect(status.code).toBe(0);
    expect(status.envelope.ok).toBe(true);
  }, 30_000);
});
