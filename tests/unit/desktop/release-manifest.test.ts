/**
 * 产物清单 CLI 集成测试（Wave 10 / S2）。
 *
 * 用临时目录里的假产物跑真实 CLI：覆盖三件齐全、缺一件退出 1、字节数与
 * SHA-256 正确、签名工具不可用写 unknown。不依赖真实 400 MB 产物。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCRIPT = join(REPO_ROOT, 'apps', 'desktop', 'scripts', 'release-manifest.mjs');
const DESKTOP_PACKAGE = JSON.parse(
  readFileSync(join(REPO_ROOT, 'apps', 'desktop', 'package.json'), 'utf8'),
) as { version: string };
const VERSION = DESKTOP_PACKAGE.version;
const PRODUCT = 'LightStudio';

interface ManifestArtifact {
  kind: string;
  file: string;
  bytes: number;
  sha256: string;
  signatureStatus: string;
}

interface Manifest {
  releaseId: string;
  version: string;
  commit: { full: string; short: string };
  builtAt: string;
  platform: string;
  arch: string;
  artifacts: ManifestArtifact[];
  toolchain: { node: string; pnpm: string; electronBuilder: string };
}

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function winArtifactFiles(): { nsis: string; portable: string; app: string } {
  return {
    nsis: `${PRODUCT}-${VERSION}-x64.exe`,
    portable: `${PRODUCT}-${VERSION}-x64-portable.exe`,
    app: `win-unpacked/${PRODUCT}.exe`,
  };
}

function macArtifactFiles(arch: 'x64' | 'arm64'): { dmg: string; zip: string; app: string } {
  const macDir = arch === 'arm64' ? 'mac-arm64' : 'mac';
  return {
    dmg: `${PRODUCT}-${VERSION}-${arch}.dmg`,
    zip: `${PRODUCT}-${VERSION}-${arch}.zip`,
    app: `${macDir}/${PRODUCT}.app/Contents/MacOS/${PRODUCT}`,
  };
}

function makeRelease(files: Record<string, Buffer>): string {
  const dir = mkdtempSync(join(tmpdir(), 'psb-manifest-'));
  tempDirs.push(dir);
  for (const [relative, content] of Object.entries(files)) {
    const absolute = join(dir, relative);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  return dir;
}

function runManifest(dir: string, env: NodeJS.ProcessEnv = {}, extraArgs: readonly string[] = []) {
  return spawnSync(process.execPath, [SCRIPT, '--dir', dir, ...extraArgs], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 120_000,
  });
}

function readManifest(dir: string): Manifest {
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
}

describe('release-manifest', () => {
  it('三件齐全时写清单，字节数、SHA-256 与表格来自实读', () => {
    const files = winArtifactFiles();
    const contents = new Map<string, Buffer>([
      [files.nsis, Buffer.from('fake-nsis-installer')],
      [files.portable, Buffer.from('fake-portable-installer')],
      [files.app, Buffer.from('fake-packaged-app')],
    ]);
    const dir = makeRelease(Object.fromEntries(contents));

    const result = runManifest(dir, {}, ['--platform', 'win32', '--arch', 'x64']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('| 产物 | 文件 | 字节数 | SHA-256 | 签名 |');
    expect(result.stdout).toContain(files.nsis);

    const manifest = readManifest(dir);
    expect(manifest.releaseId).toBe(basename(dir));
    expect(manifest.version).toBe(VERSION);
    expect(manifest.commit.full).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.commit.short).toMatch(/^[0-9a-f]{7}$/);
    expect(Number.isNaN(Date.parse(manifest.builtAt))).toBe(false);
    expect(manifest.artifacts).toHaveLength(3);
    expect(manifest.toolchain.node).toBe(process.version);
    expect(manifest.toolchain.electronBuilder).toMatch(/^\d+\.\d+\.\d+/);

    for (const [relative, content] of contents) {
      const artifact = manifest.artifacts.find(
        (candidate) => candidate.file === relative.replaceAll('\\', '/'),
      );
      expect(artifact, relative).toBeDefined();
      expect(artifact?.bytes).toBe(content.length);
      expect(artifact?.sha256).toBe(createHash('sha256').update(content).digest('hex'));
      expect(['Valid', 'NotSigned', 'unknown']).toContain(artifact?.signatureStatus);
    }
    // 脚本内逐件串行起 3 次 powershell 探签名（release-manifest.mjs:76）+ pnpm/git 子进程，
    // 全量并行下偶发越过默认 5s（2026-10-21 手记追记有计时与复现）：只放宽时限，断言原样。
    // 2026-10-24：负载下 15s 也被越过一次（S2 复验门禁实跑），放宽到 30s，与
    // vitest.config.ts 的全局口径一致；同文件未观察到断言失败。
  }, 30_000);

  it('缺一件时退出 1、列出缺项并删掉旧清单', () => {
    const files = winArtifactFiles();
    const dir = makeRelease({
      [files.nsis]: Buffer.from('fake-nsis-installer'),
      [files.app]: Buffer.from('fake-packaged-app'),
    });
    writeFileSync(join(dir, 'manifest.json'), '{"stale":true}\n');

    const result = runManifest(dir, { PSB_POWERSHELL: join(dir, 'missing-powershell.exe') }, [
      '--platform',
      'win32',
      '--arch',
      'x64',
    ]);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(files.portable);
    expect(existsSync(join(dir, 'manifest.json'))).toBe(false);
  });

  it('签名工具不可用时三件仍写 unknown，不崩；PSB_RELEASE_ID 覆盖 releaseId', () => {
    const files = winArtifactFiles();
    const dir = makeRelease({
      [files.nsis]: Buffer.from('fake-nsis-installer'),
      [files.portable]: Buffer.from('fake-portable-installer'),
      [files.app]: Buffer.from('fake-packaged-app'),
    });

    const result = runManifest(
      dir,
      {
        PSB_POWERSHELL: join(dir, 'missing-powershell.exe'),
        PSB_RELEASE_ID: 'rerun-422',
      },
      ['--platform', 'win32', '--arch', 'x64'],
    );

    expect(result.status).toBe(0);
    const manifest = readManifest(dir);
    expect(manifest.releaseId).toBe('rerun-422');
    expect(manifest.artifacts.map((artifact) => artifact.signatureStatus)).toEqual([
      'unknown',
      'unknown',
      'unknown',
    ]);
  });

  it('macOS arm64/x64 产物齐全时生成清单，codesign 不可用写 unknown 且 .zip 写 NotSigned', () => {
    for (const arch of ['arm64', 'x64'] as const) {
      const files = macArtifactFiles(arch);
      const dir = makeRelease({
        [files.dmg]: Buffer.from(`fake-dmg-${arch}`),
        [files.zip]: Buffer.from(`fake-zip-${arch}`),
        [files.app]: Buffer.from(`fake-macho-${arch}`),
      });

      const result = runManifest(dir, { PSB_CODESIGN: join(dir, 'missing-codesign') }, [
        '--platform',
        'darwin',
        '--arch',
        arch,
      ]);
      expect(result.status).toBe(0);

      const manifest = readManifest(dir);
      expect(manifest.platform).toBe('darwin');
      expect(manifest.arch).toBe(arch);
      expect(manifest.artifacts).toHaveLength(3);
      expect(manifest.artifacts.find((a) => a.kind === 'zip')?.signatureStatus).toBe('NotSigned');
      expect(manifest.artifacts.find((a) => a.kind === 'dmg')?.signatureStatus).toBe('unknown');
      expect(manifest.artifacts.find((a) => a.kind === 'app')?.signatureStatus).toBe('unknown');
    }
  });

  it('macOS 缺任一产物时退出 1 并删除旧清单', () => {
    const files = macArtifactFiles('arm64');
    const dir = makeRelease({
      [files.dmg]: Buffer.from('fake-dmg'),
      [files.app]: Buffer.from('fake-app'),
    });
    writeFileSync(join(dir, 'manifest.json'), '{"stale":true}\n');

    const result = runManifest(dir, { PSB_CODESIGN: join(dir, 'missing-codesign') }, [
      '--platform',
      'darwin',
      '--arch',
      'arm64',
    ]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(files.zip);
    expect(existsSync(join(dir, 'manifest.json'))).toBe(false);
  });

  it('release.yml 发布清单复用 INPUT_RELEASE_TAG 计算后的 tag，且不残留 0.0.0 硬编码', () => {
    const workflow = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    expect(workflow).toContain(
      'const tag = (process.env.INPUT_RELEASE_TAG || "").trim() || (process.env.GITHUB_REF_NAME || "").trim();',
    );
    expect(workflow).toContain('const tagName = tag;');
    expect(workflow).not.toContain('0.0.0');

    const studioMain = readFileSync(
      join(REPO_ROOT, 'apps', 'studio', 'src', 'server', 'main.ts'),
      'utf8',
    );
    expect(studioMain).not.toContain("appVersion: '0.0.0'");
  });
});
