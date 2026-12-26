/**
 * 桌面资源闭包的成本维度补充（W16 S7 / B 域）。
 *
 * 与 `resource-closure.test.ts` 的分工：那个文件守住「配置与代码各有一份清单」的
 * 既有六条；本文件补的是**源路径在场性、集合一致性、负面断言、族根边界、预览路径
 * 拒绝面、以及更宽的机器绑定扫描**。重复的结论不再抄一遍——凡既有文件已断言的，
 * 这里只加它没覆盖的维度，并在用例注释里标注既有覆盖位置。
 *
 * 这里同样不跑 electron-builder：真实 `win-unpacked` 闭包由 `pnpm package` 之后的
 * 人工核验负责（docs/records/2026-11-07-w16-s7-desktop.md）。
 */
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it } from 'vitest';

import {
  killTree,
  packagedLayout,
  previewTokenFilterUrls,
  resolveDesktopUserPointerDir,
  shouldAttachPreviewToken,
  startPackagedApi,
} from '../../../apps/desktop/src/services.js';
import { resolvePreviewPath } from '../../../apps/studio/src/server/preview.js';
import { readStyleFamilyRoots } from '../../../apps/studio/src/server/style-family-roots.js';
import { DIST_DIR, PREVIEW_DIR } from '../../../packages/skill-cli/src/commands/build-shared.js';

const ROOT = process.cwd();
const DESKTOP_DIR = join(ROOT, 'apps', 'desktop');
const FAKE_RESOURCES =
  process.platform === 'win32' ? join('C:', 'fake', 'resources') : '/fake/resources';
const FAKE_PROJECT = process.platform === 'win32' ? join('C:', 'project') : '/project';
const requireFromProjectIo = createRequire(join(ROOT, 'packages', 'project-io', 'package.json'));
const yaml = requireFromProjectIo('yaml') as { parse: (text: string) => unknown };

interface BuilderExtraResource {
  readonly from?: string;
  readonly to?: string;
  readonly filter?: readonly string[];
}

interface BuilderConfig {
  readonly files?: readonly string[];
  readonly asar?: boolean;
  readonly extraResources?: readonly BuilderExtraResource[];
  readonly win?: {
    readonly icon?: string;
    readonly extraResources?: readonly BuilderExtraResource[];
  };
  readonly mac?: {
    readonly icon?: string;
    readonly extraResources?: readonly BuilderExtraResource[];
  };
  readonly nsis?: { readonly include?: string };
}

const builderConfig = yaml.parse(
  readFileSync(join(DESKTOP_DIR, 'electron-builder.yml'), 'utf8'),
) as BuilderConfig;

const extraResources = builderConfig.extraResources ?? [];

function resourceTargetsFor(platform: 'win32' | 'darwin'): string[] {
  const platformExtras =
    platform === 'win32'
      ? (builderConfig.win?.extraResources ?? [])
      : (builderConfig.mac?.extraResources ?? []);
  return [...extraResources, ...platformExtras].flatMap((entry) =>
    entry.to === undefined ? [] : [entry.to],
  );
}

function extra(to: string): BuilderExtraResource | undefined {
  return extraResources.find((entry) => entry.to === to);
}

/** 把 `to` 目标展开成资源目录内的相对段（`.` 表示资源根）。 */
function targetSegments(to: string): string[] {
  return to === '.' ? [] : to.split('/');
}

function walkFiles(directory: string, output: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const target = join(directory, entry.name);
    if (entry.isDirectory()) walkFiles(target, output);
    else if (entry.isFile()) output.push(target);
  }
  return output;
}

describe('B-CFG 打包配置闭包', () => {
  it('B-CFG-01 extraResources 的源路径在场、to 唯一，且 files 与 kernel 的 filter 互相印证', () => {
    const winTargets = resourceTargetsFor('win32');
    // `to` 是复制终点，重复会互相覆盖；九条各有唯一落点（含 win 专属 git / bin）。
    expect(winTargets).toHaveLength(9);
    expect(new Set(winTargets).size).toBe(winTargets.length);
    expect(winTargets).toEqual(
      expect.arrayContaining([
        '.',
        'ui',
        'style-families',
        'runtime-vendors',
        'git',
        'bin',
        'icon.png',
        'LICENSE',
        'THIRD-PARTY-NOTICES.md',
      ]),
    );

    const macTargets = resourceTargetsFor('darwin');
    expect(macTargets).toHaveLength(8);
    expect(new Set(macTargets).size).toBe(macTargets.length);
    expect(macTargets).toEqual(
      expect.arrayContaining([
        '.',
        'ui',
        'style-families',
        'runtime-vendors',
        'bin',
        'icon.png',
        'LICENSE',
        'THIRD-PARTY-NOTICES.md',
      ]),
    );
    expect(macTargets).not.toContain('git');

    // 源路径在场性：`from` 相对 `apps/desktop/` 解析。style-families / runtime-vendors 是
    // 入库产物，必须真的在仓库里；studio/dist 与 build/icon.png 是构建产物（另行断言）。
    for (const from of [
      '../../apps/site-runtime/style-families',
      '../../apps/site-runtime/runtime-vendors',
    ]) {
      const resolved = join(DESKTOP_DIR, from);
      expect(existsSync(resolved), `缺少 extraResources 源目录：${from}`).toBe(true);
      expect(statSync(resolved).isDirectory()).toBe(true);
    }
    for (const from of ['../../LICENSE', '../../THIRD-PARTY-NOTICES.md']) {
      const resolved = join(DESKTOP_DIR, from);
      expect(existsSync(resolved), `缺少 extraResources 源文件：${from}`).toBe(true);
      expect(statSync(resolved).isFile()).toBe(true);
    }
    expect(extra('templates')).toBeUndefined();
    expect(extra('style-families')?.from).toBe('../../apps/site-runtime/style-families');
    expect(extra('runtime-vendors')?.from).toBe('../../apps/site-runtime/runtime-vendors');

    const uninstallScript = join(DESKTOP_DIR, 'scripts', 'nsis-uninstall.nsh');
    expect(existsSync(uninstallScript)).toBe(true);
    expect(statSync(uninstallScript).isFile()).toBe(true);
    expect(builderConfig.nsis?.include).toBe('scripts/nsis-uninstall.nsh');

    // 卸载清理面必须与桌面实际写入的两处壳私有目录同源：
    // 1) services.ts 写入的 %APPDATA%\light-studio（活跃站点与离屏截图指针）
    // 2) Electron 默认 userData（%APPDATA%\@psb\desktop；父目录仅在为空时移除）
    const uninstallText = readFileSync(uninstallScript, 'utf8');
    const winPointerDir = resolveDesktopUserPointerDir({ APPDATA: 'C:\\FakeAppData' }, 'win32');
    const pointerFolderName = basename(winPointerDir);
    expect(uninstallText).toContain(`RMDir /r "$APPDATA\\${pointerFolderName}"`);
    expect(uninstallText).toContain('RMDir /r "$APPDATA\\@psb\\desktop"');
    expect(uninstallText).toContain('RMDir "$APPDATA\\@psb"');
    expect(uninstallText).not.toContain('RMDir /r "$APPDATA\\@psb"');
    expect(uninstallText).not.toContain('PSB_PROJECT_ROOT');

    // build/icon.png 是生成物（不入库，见 make-icon.mjs 头注释），所以断言生成链：
    // 脚本在场 + package.json 的 build/package 都调它 + yml 两处都指同一个路径。
    const makeIcon = join(DESKTOP_DIR, 'scripts', 'make-icon.mjs');
    expect(existsSync(makeIcon)).toBe(true);
    expect(readFileSync(makeIcon, 'utf8')).toContain("'build', 'icon.png'");
    const desktopPackage = JSON.parse(readFileSync(join(DESKTOP_DIR, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(desktopPackage.scripts?.['build']).toContain('scripts/make-icon.mjs');
    expect(desktopPackage.scripts?.['package']).toContain('scripts/make-icon.mjs');
    expect(extra('icon.png')?.from).toBe('build/icon.png');
    expect(builderConfig.win?.icon).toBe('build/icon.png');
    expect(builderConfig.mac?.icon).toBe('build/icon.png');

    // kernel 不进 asar（files 排除）又必在 resources（`.` 条目的 filter 收进来）。
    // 两条清单必须同时成立，只改一边就会出现「打了包但没有内核」或「内核进 asar 且
    // sharp 的 .node 被压进去」。
    expect(builderConfig.files).toEqual(
      expect.arrayContaining(['dist/**/*', '!dist/kernel/**', '!dist/package.json']),
    );
    expect(builderConfig.asar).toBe(true);
    expect(extra('.')?.from).toBe('dist');
    expect(extra('.')?.filter).toEqual(
      expect.arrayContaining(['kernel', 'kernel/**/*', 'package.json']),
    );
    // 内核不能被另开一条 `to: kernel` 复制（会与 `.` 条目的 filter 重复且绕过 node_modules 规则）。
    expect(winTargets).not.toContain('kernel');
    expect(macTargets).not.toContain('kernel');
  });

  it('B-CFG-02 packagedLayout 的入口全部落在对应平台 extraResources 的 to 集合里', () => {
    const resources = FAKE_RESOURCES;
    const layout = packagedLayout(resources, 'win32');
    const targets = resourceTargetsFor('win32');

    // 每个入口的第一段必须由某条 extraResources 产生；没有对应条目 = 装完少东西。
    const entries: readonly { readonly key: string; readonly path: string; readonly to: string }[] =
      [
        { key: 'uiDir', path: layout.uiDir, to: 'ui' },
        { key: 'styleFamiliesDir', path: layout.styleFamiliesDir, to: 'style-families' },
        { key: 'runtimeVendorsDir', path: layout.runtimeVendorsDir, to: 'runtime-vendors' },
        { key: 'gitExecutable', path: layout.gitExecutable, to: 'git' },
        { key: 'binDir', path: layout.binDir, to: 'bin' },
        { key: 'kernelEntry', path: layout.kernelEntry, to: '.' },
      ];
    for (const entry of entries) {
      expect(targets, `${entry.key} 没有对应的 extraResources.to`).toContain(entry.to);
      const segments = relative(resources, entry.path).split(/[\\/]/u);
      expect(segments.length).toBeGreaterThan(0);
      // kernel 走 `.` 条目，其第一段是 filter 里列出的 `kernel`；其余直接对齐 to。
      const first = segments[0];
      const expectedFirst = entry.to === '.' ? 'kernel' : entry.to;
      expect(first, `${entry.key} 的首段不在打包布局内`).toBe(expectedFirst);
      // 返回的必须是安装包内的绝对路径：不带仓库相对前缀、不含 `..`。
      expect(isAbsolute(entry.path)).toBe(true);
      expect(relative(resources, entry.path).startsWith('..')).toBe(false);
      expect(entry.path.startsWith('apps')).toBe(false);
      expect(entry.path.startsWith('packages')).toBe(false);
    }

    const macLayout = packagedLayout(resources, 'darwin');
    const macTargets = resourceTargetsFor('darwin');
    expect(macLayout.gitExecutable).toBe('');
    for (const entry of [
      { key: 'uiDir', path: macLayout.uiDir, to: 'ui' },
      { key: 'styleFamiliesDir', path: macLayout.styleFamiliesDir, to: 'style-families' },
      { key: 'runtimeVendorsDir', path: macLayout.runtimeVendorsDir, to: 'runtime-vendors' },
      { key: 'binDir', path: macLayout.binDir, to: 'bin' },
      { key: 'kernelEntry', path: macLayout.kernelEntry, to: '.' },
    ]) {
      expect(macTargets).toContain(entry.to);
    }

    // 反向：`.to === '.'` 的条目只能贡献 kernel 与 package.json，不能顺手带上别的目录。
    const rootFilter = extra('.')?.filter ?? [];
    for (const allowed of ['kernel', 'kernel/**/*', 'package.json']) {
      expect(rootFilter).toContain(allowed);
    }
    expect(
      rootFilter.every((pattern) => pattern.startsWith('kernel') || pattern === 'package.json'),
    ).toBe(true);

    // `.to === '.'` 的 `to` 段为空，其余条目的段数正好铺出四个入口中的三个。
    expect(targetSegments('.')).toEqual([]);
    expect(targetSegments('ui')).toEqual(['ui']);
  });

  it('B-CFG-03 packagedLayout 空/相对输入不拼出仓库绝对根，内核入口固定 server.mjs', () => {
    const empty = packagedLayout('');
    // 空 resourcesPath 仍按相对拼接（打包外的误用要在路径形状上先露馅）。
    expect(empty.kernelEntry).toBe(join('kernel', 'server.mjs'));
    expect(empty.uiDir).toBe('ui');
    expect(empty.styleFamiliesDir).toBe('style-families');
    expect(empty.runtimeVendorsDir).toBe('runtime-vendors');
    expect(basename(empty.kernelEntry)).toBe('server.mjs');

    const emptyPaths: readonly string[] = [
      empty.kernelEntry,
      empty.uiDir,
      empty.styleFamiliesDir,
      empty.runtimeVendorsDir,
    ];
    for (const value of emptyPaths) {
      expect(isAbsolute(value)).toBe(false);
      expect(value.includes('..')).toBe(false);
      expect(value.startsWith('apps')).toBe(false);
      expect(value.startsWith('packages')).toBe(false);
      // 不能把开发期的 REPO_ROOT 漏进生产路径。
      expect(value.includes(ROOT)).toBe(false);
    }

    // 反证：给绝对 resourcesPath 时结果跟着走，说明上面不是「永远相对」的巧合。
    const absolute = packagedLayout(FAKE_RESOURCES);
    expect(isAbsolute(absolute.kernelEntry)).toBe(true);
    expect(absolute.kernelEntry.includes(ROOT)).toBe(false);
  });
});

describe('B-BOOT 生产启动注入', () => {
  it('B-BOOT-01 --ui-dir / PSB_PRODUCTION_STYLE_FAMILIES / PSB_RUNTIME_VENDORS 与 packagedLayout 同源', async () => {
    // 既有 resource-closure.test.ts 的对应用例是**字面量**对账（join(resources,'ui') 等）；
    // 这条改成**常量**对账：壳注入的必须就是 packagedLayout 的返回值，改布局时两边一起动。
    const sandbox = await mkdtemp(join(tmpdir(), 'psb-s7b-boot-'));
    const resources = join(sandbox, 'resources');
    const project = join(sandbox, 'project');
    const bootRecord = join(sandbox, 'boot.json');
    await mkdir(join(resources, 'kernel'), { recursive: true });
    await mkdir(join(resources, 'ui'), { recursive: true });
    await mkdir(join(resources, 'style-families'), { recursive: true });
    await mkdir(join(resources, 'runtime-vendors'), { recursive: true });
    await mkdir(project, { recursive: true });
    // 假内核沿用既有握手契约：写会话 + 留证 argv/env，然后挂住不退。
    await writeFile(
      join(resources, 'kernel', 'server.mjs'),
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "import { join } from 'node:path';",
        "const at = process.argv.indexOf('--project');",
        'const project = at === -1 ? process.cwd() : process.argv[at + 1];',
        "mkdirSync(join(project, '.studio'), { recursive: true });",
        'writeFileSync(process.env.PSB_S7B_BOOT_RECORD, JSON.stringify({',
        '  argv: process.argv.slice(2),',
        '  env: {',
        '    families: process.env.PSB_PRODUCTION_STYLE_FAMILIES,',
        '    runtimeVendors: process.env.PSB_RUNTIME_VENDORS,',
        '  },',
        '}));',
        "writeFileSync(join(project, '.studio', 'session.json'), JSON.stringify({",
        '  port: 4319,',
        "  token: 's7b-token',",
        '  pid: process.pid,',
        '  startedAt: new Date().toISOString(),',
        '}));',
        'setInterval(() => {}, 1000);',
        '',
      ].join('\n'),
      'utf8',
    );

    const previous = process.env.PSB_S7B_BOOT_RECORD;
    process.env.PSB_S7B_BOOT_RECORD = bootRecord;
    let child: ChildProcess | undefined;
    try {
      const started = await startPackagedApi(project, resources, 15_000);
      child = started.child;
      const layout = packagedLayout(resources);
      expect(started.session.port).toBe(4319);
      const record = JSON.parse(await readFile(bootRecord, 'utf8')) as {
        argv: string[];
        env: Record<string, string | undefined>;
      };
      expect(record.argv).toEqual(['--project', project, '--ui-dir', layout.uiDir]);
      expect(record.argv[3]).toBe(layout.uiDir);
      expect(record.env.families).toBe(layout.styleFamiliesDir);
      expect(record.env.runtimeVendors).toBe(layout.runtimeVendorsDir);
    } finally {
      if (child?.pid !== undefined) {
        killTree(child.pid);
        if (child.exitCode === null && child.signalCode === null) {
          await Promise.race([once(child, 'exit'), delay(3_000)]);
        }
      }
      if (previous === undefined) delete process.env.PSB_S7B_BOOT_RECORD;
      else process.env.PSB_S7B_BOOT_RECORD = previous;
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it('B-BOOT-02 psb.cmd 与 POSIX psb 入口均透传 PSB_RUNTIME_VENDORS 且保持纯 ASCII', () => {
    const cmdText = readFileSync(join(DESKTOP_DIR, 'resources', 'bin', 'psb.cmd'), 'utf8');
    expect([...cmdText].every((char) => char.charCodeAt(0) < 128)).toBe(true);
    expect(cmdText).not.toContain('PSB_BUILTIN_TEMPLATES');
    expect(cmdText).toContain(
      'set "PSB_PRODUCTION_STYLE_FAMILIES=%PSB_RESOURCES%\\style-families"',
    );
    expect(cmdText).toContain('set "PSB_RUNTIME_VENDORS=%PSB_RESOURCES%\\runtime-vendors"');

    const posixText = readFileSync(join(DESKTOP_DIR, 'resources', 'bin', 'psb'), 'utf8');
    expect([...posixText].every((char) => char.charCodeAt(0) < 128)).toBe(true);
    expect(posixText.startsWith('#!/bin/sh\n')).toBe(true);
    expect(posixText).not.toContain('\r\n');
    expect(posixText).toContain('PSB_PRODUCTION_STYLE_FAMILIES="$PSB_RESOURCES/style-families"');
    expect(posixText).toContain('PSB_RUNTIME_VENDORS="$PSB_RESOURCES/runtime-vendors"');
    expect(posixText).toContain('--cli-mode "$@"');
  });

  it('B-BOOT-03 installPreviewToken 覆盖整站预览、板块预览弹窗（含查询串与子资源）与缩略图', () => {
    const port = 4317;
    const patterns = previewTokenFilterUrls(port);
    expect(patterns).toContain(`http://127.0.0.1:${String(port)}/api/preview/*`);
    expect(patterns).toContain(`http://127.0.0.1:${String(port)}/api/blocks/preview*`);
    expect(patterns).toContain(`http://127.0.0.1:${String(port)}/api/blocks/thumb*`);

    expect(
      shouldAttachPreviewToken(
        'http://127.0.0.1:4317/api/blocks/preview/swiss-editorial/three-darkroom-bath/1.0.0?variant=default&tone=dark&locale=zh-CN&origin=official',
        port,
      ),
    ).toBe(true);
    expect(
      shouldAttachPreviewToken(
        'http://127.0.0.1:4317/api/blocks/preview-asset/three-123456.js',
        port,
      ),
    ).toBe(true);
    expect(
      shouldAttachPreviewToken(
        'http://127.0.0.1:4317/api/blocks/thumb/swiss-editorial/three-darkroom-bath/1.0.0?tone=light&origin=official',
        port,
      ),
    ).toBe(true);
    expect(shouldAttachPreviewToken('http://127.0.0.1:4317/api/save', port)).toBe(false);
  });
});

describe('B-FAM 生产族根发现', () => {
  it('B-FAM-01 多族升序、非目录忽略、缺 family.json 跳过、空目录 []、不存在路径 ENOENT', async () => {
    // 排序与空目录已在 tests/unit/studio/server/style-family-roots.test.ts 覆盖；
    // 本条补它没断言的「缺 family.json 的目录被跳过」与「不存在路径向上抛 ENOENT」。
    const root = await mkdtemp(join(tmpdir(), 'psb-s7b-families-'));
    try {
      await mkdir(join(root, 'zeta-family'));
      await mkdir(join(root, 'alpha-family'));
      await mkdir(join(root, 'notes'));
      await writeFile(join(root, 'zeta-family', 'family.json'), '{}');
      await writeFile(join(root, 'alpha-family', 'family.json'), '{}');
      await writeFile(join(root, 'registry.json'), '{}');

      const discovered = await readStyleFamilyRoots(root);
      expect(discovered).toEqual([join(root, 'alpha-family'), join(root, 'zeta-family')]);
      // 升序是名字序，不是目录项顺序（fs 不保证顺序）。
      expect(discovered.map((item) => basename(item))).toEqual(['alpha-family', 'zeta-family']);
      // 缺 family.json 的目录不入选；顶层文件也不入选。
      expect(discovered).not.toContain(join(root, 'notes'));
      expect(discovered.every((item) => statSync(item).isDirectory())).toBe(true);

      const empty = await mkdtemp(join(tmpdir(), 'psb-s7b-families-empty-'));
      try {
        expect(await readStyleFamilyRoots(empty)).toEqual([]);
      } finally {
        await rm(empty, { recursive: true, force: true });
      }

      // 路径不存在不吞：ENOENT 要一路抛给调用方（与「缺 family.json 吞掉」区分开）。
      await expect(readStyleFamilyRoots(join(root, 'does-not-exist'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('B-FAM-02 发现仓库的登记族，且返回项按名字升序、family.json 均为文件', async () => {
    // 具体族名单和隔离清单摘要在 resource-closure.test.ts 断言；
    // 这里只补它没覆盖的**排序与多族推广**维度：返回项的 basename 严格升序、
    // 全部是根的直接子目录、family.json 都是文件——多于一个族时这些不变量仍成立。
    const familiesRoot = join(ROOT, 'apps', 'site-runtime', 'style-families');
    const discovered = await readStyleFamilyRoots(familiesRoot);

    const names = discovered.map((item) => basename(item));
    expect(names).toEqual([...names].sort());
    for (const familyRoot of discovered) {
      expect(relative(familiesRoot, familyRoot).includes('..')).toBe(false);
      expect(statSync(familyRoot).isDirectory()).toBe(true);
      expect(statSync(join(familyRoot, 'family.json')).isFile()).toBe(true);
    }
    // 顶层只有族目录：任何非目录条目都不会被当族收进来。
    expect(readdirSync(familiesRoot).sort()).toEqual(names);
  });
});

describe('B-PREV 预览落盘路径', () => {
  it('B-PREV-01 locale 段拒绝面：空/点/空格/斜杠一律 null，合法 locale 通过', () => {
    const root = FAKE_PROJECT;
    for (const locale of ['', '..', 'zh CN', 'zh/CN', '.']) {
      expect(resolvePreviewPath(root, locale, ['index.html']), `locale=${locale}`).toBeNull();
    }
    // 合法形状：字母开头、字母数字与连字符。
    expect(resolvePreviewPath(root, 'zh-CN', ['index.html'])).not.toBeNull();
    expect(resolvePreviewPath(root, 'en', ['index.html'])).toBe(
      join(root, DIST_DIR, PREVIEW_DIR, 'en', 'index.html'),
    );
  });

  it('B-PREV-02 segments 拒绝面；合法嵌套落在 dist/.preview/<locale>/ 且与构建常量一致', () => {
    const root = FAKE_PROJECT;
    // 与既有用例的差异：这里把「空串 / 点 / 反斜杠 / 盘符 / 点开头」逐段枚举成表，
    // 既有的 resource-closure.test.ts 只挑了单个样本。
    const rejected = ['', '.', '..', 'a\\b', 'a:b', '.hidden', '..hidden'];
    for (const segment of rejected) {
      expect(resolvePreviewPath(root, 'zh-CN', [segment]), `segment=${segment}`).toBeNull();
    }
    // 组合里的坏段同样整条拒绝（不是只看第一段）。
    expect(resolvePreviewPath(root, 'zh-CN', ['a', '..', 'b.html'])).toBeNull();

    const nested = resolvePreviewPath(root, 'zh-CN', ['a', 'b.html']);
    expect(nested).toBe(join(root, DIST_DIR, PREVIEW_DIR, 'zh-CN', 'a', 'b.html'));
    expect(nested?.startsWith(join(root, DIST_DIR, PREVIEW_DIR, 'zh-CN'))).toBe(true);

    // 路径与构建侧常量同源：改任意一边都会让预览与产物错位。
    expect(DIST_DIR).toBe('dist');
    expect(PREVIEW_DIR).toBe('.preview');
    expect(nested).toBe(join(root, 'dist', '.preview', 'zh-CN', 'a', 'b.html'));
  });
});

describe('B-SCAN 机器绑定扫描', () => {
  it('B-SCAN-01 运行时源码与打包配置没有 %USERPROFILE% / macOS 用户目录 / file:// 盘符路径', () => {
    // 增量的三类模式。既有 resource-closure.test.ts 已扫过 Windows 用户路径、Unix
    // `home` 路径、MCP 配置、私钥、API 密钥；这里不重复那五类，只补：
    //   1) `%USERPROFILE%`（Windows 环境变量展开成机器绑定路径）
    //   2) macOS 的 `/Users/<name>/`
    //   3) `file://` 后面跟绝对盘符（Electron 的 loadURL/loadFile 误用会留痕）
    const scanRoots = [
      join(ROOT, 'apps', 'desktop', 'src'),
      join(ROOT, 'apps', 'desktop', 'scripts'),
      join(ROOT, 'apps', 'studio', 'src'),
      join(ROOT, 'packages'),
      join(ROOT, '.agents'),
    ];
    const extensions = new Set(['.ts', '.tsx', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml']);
    const patterns: readonly { readonly name: string; readonly pattern: RegExp }[] = [
      { name: 'USERPROFILE 环境变量', pattern: /%USERPROFILE%/iu },
      { name: 'macOS 用户目录绝对路径', pattern: /\/Users\/[A-Za-z0-9._-]+\//u },
      { name: 'file:// + 绝对盘符路径', pattern: /file:\/\/[^\s"')]*?[A-Za-z]:[\\/]/u },
    ];

    const hits: string[] = [];
    for (const directory of scanRoots) {
      if (!existsSync(directory)) continue;
      for (const file of walkFiles(directory)) {
        if (!extensions.has(extname(file).toLowerCase())) continue;
        const text = readFileSync(file, 'utf8');
        for (const { name, pattern } of patterns) {
          if (pattern.test(text)) hits.push(`${name}: ${file}`);
        }
      }
    }
    const configText = readFileSync(join(DESKTOP_DIR, 'electron-builder.yml'), 'utf8');
    for (const { name, pattern } of patterns) {
      if (pattern.test(configText)) hits.push(`${name}: apps/desktop/electron-builder.yml`);
    }
    expect(hits).toEqual([]);
  });
});
