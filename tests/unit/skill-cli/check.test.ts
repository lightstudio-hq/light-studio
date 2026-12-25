/**
 * `psb check` 与 `psb verify` 的契约测试（skill-commands.md §5.2 / §2 / §3.3）。
 *
 * 这一组只钉「命令面」的事：级别选择、退出码、`verify` 与 `check --level publish` 的
 * 等价性、以及发布级在没有产物时的 `stale` 口径。规则本身的判决归 `tests/unit/checks`。
 *
 * `verify` 是 `check --level publish` 的**纯别名**（§2），不是第二份实现——所以这里的
 * 等价性用例比较的是两次 stdout，只忽略 `command` 与 `durationMs`。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { gitInit } from '../../../packages/git-service/src/index.js';
import { readPrevPublishedWorkIds } from '../../../packages/skill-cli/src/check-input.js';
import { main } from '../../../packages/skill-cli/src/main.js';

import {
  copyMinimalFixture,
  copyTypicalFixture,
  freshDir,
  makeDeps,
  removeDir,
} from './helpers.js';

// ADR-0053 §3-4 要求「缺省三级不读发布记录」可被证明：把 check-input 的投影函数包一层
// spy（importOriginal 保真，其余导出原样）。只影响本文件的模块图，其余用例不关心它。
// eslint 禁 import() 类型注解：actual 按宽记录收，投影函数按源签名显式标注。
vi.mock('../../../packages/skill-cli/src/check-input.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const realReadPrev = actual['readPrevPublishedWorkIds'] as (
    root: string,
    locales: readonly string[],
    works: readonly { readonly id: string }[],
  ) => Promise<ReadonlySet<string>>;
  return { ...actual, readPrevPublishedWorkIds: vi.fn(realReadPrev) };
});

const readPrevPublishedWorkIdsSpy = vi.mocked(readPrevPublishedWorkIds);

const created: string[] = [];

afterEach(async () => {
  while (created.length > 0) {
    const dir = created.pop();
    if (dir !== undefined) await removeDir(dir);
  }
});

interface Envelope {
  readonly ok: boolean;
  readonly exitCode: number;
  readonly command: string;
  readonly durationMs?: number;
  readonly errorKind?: string;
  readonly diagnostics?: readonly { readonly code: string; readonly severity: string }[];
  readonly value?: Record<string, unknown>;
  readonly conclusions?: readonly { readonly ruleId: string; readonly verdict: string }[];
}

async function project(name: string): Promise<string> {
  const dir = await copyMinimalFixture(name);
  created.push(dir);
  const init = await gitInit(dir);
  expect(init.ok).toBe(true);
  return dir;
}

async function invoke(
  argv: readonly string[],
  cwd: string,
): Promise<{ code: number; json: Envelope; out: string }> {
  const { deps, out } = makeDeps(cwd);
  const code = await main([...argv], deps);
  const stdout = out.join('');
  expect(stdout.endsWith('\n')).toBe(true);
  const lines = stdout.trimEnd().split('\n');
  expect(lines).toHaveLength(1);
  return { code, json: JSON.parse(lines[0] ?? '{}') as Envelope, out: stdout };
}

/** §2 的别名口径：除 `command` 与 `durationMs` 外两次输出必须一致。 */
function withoutAliasNoise(stdout: string): Record<string, unknown> {
  const parsed = JSON.parse(stdout) as Record<string, unknown>;
  delete parsed['command'];
  delete parsed['durationMs'];
  return parsed;
}

function conclusionsOf(json: Envelope): readonly { ruleId: string; verdict: string }[] {
  const value = json.value;
  const list = value?.['conclusions'];
  return Array.isArray(list) ? (list as { ruleId: string; verdict: string }[]) : [];
}

describe('§5.2 check 的级别与只读性', () => {
  it('默认跑 save/relation/source：首页地址 index 豁免保留字 ⇒ 退出 0，且不建锁、不建 dist', async () => {
    const dir = await project('check-default');
    const result = await invoke(['check', '--root', dir], dir);

    // 首页的 `index` 不是用户可选 slug，CHK-01 对它豁免（ADR-0019 / D-085）。
    expect(result.code).toBe(0);
    expect(result.json.ok).toBe(true);
    expect(result.json.value?.['level']).toEqual(['save', 'relation', 'source']);
    expect(result.json.value?.['readOnly']).toBe(true);
    expect(result.json.diagnostics ?? []).toEqual([]);

    // §5.2「写：一个字节都不写」——只读命令也不取锁（§3.5）。
    expect(existsSync(join(dir, '.lock'))).toBe(false);
    expect(existsSync(join(dir, 'dist'))).toBe(false);
  });

  it('作品地址撞保留字仍然退出 1（豁免只给首页）', async () => {
    const dir = await project('check-reserved-work');
    const file = join(dir, 'project.json');
    const { readFileSync, writeFileSync } = await import('node:fs');
    const data = JSON.parse(readFileSync(file, 'utf8')) as {
      addresses: Record<string, Record<string, string>>;
    };
    data.addresses['zh-CN'] = {
      ...data.addresses['zh-CN'],
      '01JD8Q2W3X4Y5Z6A7B8C9D0E2G': 'works',
    };
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

    const result = await invoke(['check', '--root', dir], dir);

    expect(result.code).toBe(1);
    expect(result.json.ok).toBe(false);
    expect(result.json.errorKind).toBe('diagnostics');
    expect(result.json.diagnostics?.map((entry) => entry.code)).toContain('address.reserved_word');
  });

  it('--only 赢过 --level：只跑 CHK-02 时没有保留字结论，退出 0', async () => {
    const dir = await project('check-only');
    const result = await invoke(['check', '--root', dir, '--only', 'CHK-02'], dir);

    expect(result.code).toBe(0);
    expect(result.json.ok).toBe(true);
    expect(conclusionsOf(result.json).map((entry) => entry.ruleId)).toEqual(['CHK-02']);
    expect(conclusionsOf(result.json)[0]?.verdict).toBe('pass');
  });

  it('check 不改 project.json 一个字节', async () => {
    const dir = await project('check-bytes');
    const before = await import('node:fs').then(({ readFileSync }) =>
      readFileSync(join(dir, 'project.json'), 'utf8'),
    );

    await invoke(['check', '--root', dir], dir);

    const after = await import('node:fs').then(({ readFileSync }) =>
      readFileSync(join(dir, 'project.json'), 'utf8'),
    );
    expect(after).toBe(before);
  });
});

describe('§5.2 发布级：没有产物是 stale，不是错误也不是通过', () => {
  it('dist 不存在 ⇒ 退出 1、CHK-12 stale、带 build.stale、artifactPresent=false', async () => {
    const dir = await project('check-publish-missing');
    const result = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(result.code).toBe(1);
    expect(result.json.ok).toBe(false);
    expect(result.json.errorKind).toBe('diagnostics');
    expect(result.json.value?.['artifactPresent']).toBe(false);

    const chk12 = conclusionsOf(result.json).find((entry) => entry.ruleId === 'CHK-12');
    expect(chk12?.verdict).toBe('stale');
    // 顶层 diagnostics[] 必须放「导致失败的那条」——build.stale 是 warning 级，不能因此漏掉。
    expect(result.json.diagnostics?.map((entry) => entry.code)).toContain('build.stale');
  });

  it('build 之后再 check --level publish：artifactPresent=true', async () => {
    const dir = await project('check-publish-present');
    const built = await invoke(['build', '--root', dir], dir);
    expect(built.code).toBe(0);

    const result = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(result.json.value?.['artifactPresent']).toBe(true);
  });
});

describe('§2 verify 是 check --level publish 的纯别名', () => {
  it('同一状态下两次 stdout 除 command / durationMs 外逐字节相同', async () => {
    const dir = await project('verify-alias');

    const verify = await invoke(['verify', '--root', dir], dir);
    const check = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(verify.code).toBe(check.code);
    expect(verify.json.command).toBe('verify');
    expect(check.json.command).toBe('check');
    expect(withoutAliasNoise(verify.out)).toEqual(withoutAliasNoise(check.out));
  });
});

describe('§5.2 check 的读入失败', () => {
  it('不是项目目录 ⇒ 2 / precondition / not-a-project', async () => {
    const dir = await freshDir('check-not-a-project');
    created.push(dir);

    const result = await invoke(['check', '--root', dir], dir);

    expect(result.code).toBe(2);
    expect(result.json.errorKind).toBe('precondition');
  });
});

/**
 * ADR-0053（D-192）的发布级升级呈现。夹具的 W005 是天生的单帧组照：首发布时没有
 * 上一版记录（不注入），它照常进产物成为「曾公开」；此后 `check --level publish`
 * 对同一盘面就该报出 wouldBlock 恰一项。
 */
describe('§5.2 发布级升级呈现（ADR-0053 wouldBlock）', () => {
  const ONE_FRAME_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW005';
  const UPGRADE_CODE = 'work.series_single_member';

  async function typicalProject(name: string): Promise<string> {
    const dir = await copyTypicalFixture(name);
    created.push(dir);
    const init = await gitInit(dir);
    expect(init.ok).toBe(true);
    return dir;
  }

  async function publishOnce(dir: string): Promise<void> {
    expect((await invoke(['publish', '--root', dir, '--no-commit'], dir)).code).toBe(0);
  }

  it('发布过 → check --level publish：wouldBlock 恰一项，exitCode 仍为 0（warning 不改码）', async () => {
    const dir = await typicalProject('check-wouldblock-hit');
    await publishOnce(dir);

    const result = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(result.code).toBe(0);
    expect(result.json.ok).toBe(true);
    expect(result.json.value?.['wouldBlock']).toEqual([
      {
        code: UPGRADE_CODE,
        target: { kind: 'work', id: ONE_FRAME_WORK_ID },
        reason: 'previously-published',
      },
    ]);
  });

  it('verify 与 check --level publish 同盘面：除 command / durationMs 外逐字节相同（§9 断言 5）', async () => {
    const dir = await typicalProject('check-wouldblock-alias');
    await publishOnce(dir);

    const verify = await invoke(['verify', '--root', dir], dir);
    const check = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(verify.code).toBe(check.code);
    expect(verify.json.command).toBe('verify');
    expect(check.json.command).toBe('check');
    expect(withoutAliasNoise(verify.out)).toEqual(withoutAliasNoise(check.out));
    expect((check.json.value?.['wouldBlock'] as unknown[]).length).toBe(1);
  });

  it('从未公开（build 过但没有发布记录）→ 整键省略', async () => {
    const dir = await typicalProject('check-wouldblock-no-record');
    expect((await invoke(['build', '--root', dir], dir)).code).toBe(0);

    const result = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(result.json.value?.['artifactPresent']).toBe(true);
    expect('wouldBlock' in (result.json.value ?? {})).toBe(false);
  });

  it('发布记录损坏 → 整键省略、不报错（「缓存不是真相」）', async () => {
    const dir = await typicalProject('check-wouldblock-corrupt');
    await publishOnce(dir);
    writeFileSync(join(dir, 'dist', 'zh-CN', 'publish-record.json'), '{broken', 'utf8');

    const result = await invoke(['check', '--root', dir, '--level', 'publish'], dir);

    expect(result.code).toBe(0);
    expect('wouldBlock' in (result.json.value ?? {})).toBe(false);
  });

  it('缺省三级：整键省略且不读发布记录；同盘面发布级能命中（反证省略来自「没读」）', async () => {
    const dir = await typicalProject('check-wouldblock-save-no-read');
    await publishOnce(dir);
    readPrevPublishedWorkIdsSpy.mockClear();

    const save = await invoke(['check', '--root', dir], dir);

    expect(save.code).toBe(0);
    expect('wouldBlock' in (save.json.value ?? {})).toBe(false);
    expect(readPrevPublishedWorkIdsSpy).not.toHaveBeenCalled();

    const publish = await invoke(['check', '--root', dir, '--level', 'publish'], dir);
    expect('wouldBlock' in (publish.json.value ?? {})).toBe(true);
  });

  it('BUG-011：损坏/空 manifest、篡改产物、缺失 HTML 与 --only CHK-12 均如实失败', async () => {
    // 1. 缺产物时 --only CHK-12 报 stale 并退出 1
    const missingDir = await project('check-only-chk12-missing');
    const onlyMissing = await invoke(
      ['check', '--root', missingDir, '--only', 'CHK-12'],
      missingDir,
    );
    expect(onlyMissing.code).toBe(1);
    expect(conclusionsOf(onlyMissing.json).find((c) => c.ruleId === 'CHK-12')?.verdict).toBe(
      'stale',
    );

    // 2. 损坏/空 manifest 报 build.asset_hash_mismatch 并退出 1
    const dir = await typicalProject('check-corrupt-and-tampered');
    expect((await invoke(['build', '--root', dir], dir)).code).toBe(0);
    const okPublish = await invoke(['check', '--root', dir, '--level', 'publish'], dir);
    expect(okPublish.code).toBe(0);

    const manifestPath = join(dir, 'dist', 'zh-CN', 'site-manifest.json');
    const origManifest = readFileSync(manifestPath, 'utf8');
    writeFileSync(manifestPath, '{broken', 'utf8');
    const corrupt = await invoke(['check', '--root', dir, '--level', 'publish'], dir);
    expect(corrupt.code).toBe(1);
    expect(corrupt.json.diagnostics?.map((d) => d.code)).toContain('build.asset_hash_mismatch');

    // 3. 恢复 manifest，但篡改 HTML 页面字节
    writeFileSync(manifestPath, origManifest, 'utf8');
    const indexPath = join(dir, 'dist', 'zh-CN', 'index.html');
    const origHtml = readFileSync(indexPath, 'utf8');
    writeFileSync(indexPath, `${origHtml}<!-- tampered -->`, 'utf8');
    const tampered = await invoke(['check', '--root', dir, '--level', 'publish'], dir);
    expect(tampered.code).toBe(1);
    expect(tampered.json.diagnostics?.map((d) => d.code)).toContain('build.asset_hash_mismatch');
  });
});
