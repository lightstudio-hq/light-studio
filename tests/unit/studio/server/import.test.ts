/**
 * 素材导入（studio-http.md §3 的 /api/import/scan 与 /api/import/apply）。
 *
 * 走真实 HTTP（与 read/save 的用例同一套脚手架）：夹具 typical 提供「已有一批
 * 素材」的项目现状，照片目录在 tests/.tmp 里现场生成——fresh 图用手写的最小
 * PNG（zlib + CRC32，不引第三方），重复图直接复制夹具里已有 asset 的原件。
 *
 * W16 S7 P3（ADR-0078 / D-227）之后本文件只保留**仍可达**的路径：
 * - scan 全部只读用例（v1 继续可用）；
 * - apply 的真实产品锁冲突（locked，发生在版本门之前）；
 * - completePublicVariants 直调（不经过 applyImport，与版本门无关）。
 * apply 在 v1 下的拒写与零副作用见 import-write-guard.test.ts；正向导入算法
 * （原件复制 / 去重 / WorkSchema / 缺索引首导 / 缩略图）已整体迁入
 * import-algorithm.test.ts 的受控允许环境（合法 v2 夹具 + 锁替身），业务断言
 * 未删减。
 */

import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { sha256File } from '../../../../packages/media/src/index.js';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  freshDir,
  makePng,
  startServerOnTypical,
  stopServer,
  TYPICAL_FIXTURE,
  type StudioServer,
} from './helpers.js';

let server: StudioServer;
let root: string;
let photosDir: string;
/** 夹具 assets.json 的第一条（拿它的原件字节造「重复」用例）。 */
let fixtureFirstAsset: { id: string; sha256: string; originalPath: string };

beforeAll(async () => {
  const started = await startServerOnTypical('import-routes');
  server = started.server;
  root = started.root;
  const open = await api(server, 'POST', '/api/open', { body: { root } });
  expect(open.json()).toMatchObject({ ok: true });

  const assets = JSON.parse(await readFile(join(root, 'content', 'assets.json'), 'utf8')) as {
    id: string;
    sha256: string;
    originalPath: string;
  }[];
  fixtureFirstAsset = assets[0] as NonNullable<(typeof assets)[number]>;

  photosDir = await freshDir('import-photos');
  await mkdir(photosDir, { recursive: true });
  await writeFile(join(photosDir, 'fresh-a.png'), makePng(8, 8, 200));
  await writeFile(join(photosDir, 'fresh-b.png'), makePng(12, 6, 90));
  await writeFile(join(photosDir, 'notes.txt'), '不是图片', 'utf8');
  await writeFile(join(photosDir, 'broken.avif'), 'avif 字节本服务不支持', 'utf8');
  await writeFile(join(photosDir, 'fake.png'), '这不是 PNG，只是扩展名叫 png', 'utf8');
  await mkdir(join(photosDir, 'sub'), { recursive: true });
  await writeFile(join(photosDir, 'sub', 'inner.png'), makePng(8, 8, 1));
  // 「重复」用例：夹具首条 asset 的原件换个名字放进照片目录。
  await cp(join(TYPICAL_FIXTURE, fixtureFirstAsset.originalPath), join(photosDir, 'dup.png'));
});

afterAll(async () => {
  if (server !== undefined && root !== undefined) {
    await stopServer(server, root);
  }
});

interface ScanEnvelope {
  ok: boolean;
  errorKind?: string;
  usage?: { arg: string };
  precondition?: { reason: string };
  value?: {
    directory: string;
    total: number;
    candidates: {
      path: string;
      fileName: string;
      bytes: number;
      mime: string;
      width: number;
      height: number;
      sha256: string;
      duplicateOf: string | null;
    }[];
  };
}

describe('POST /api/import/scan', () => {
  it('未打开项目 → 200 { precondition: not-a-project }', async () => {
    const fresh = await startServerOnTypical('import-scan-not-open');
    try {
      const response = await api(fresh.server, 'POST', '/api/import/scan', {
        body: { directory: photosDir },
      });
      expect(response.status).toBe(200);
      expect(response.json()).toMatchObject({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'not-a-project' },
      });
    } finally {
      await stopServer(fresh.server, fresh.root);
    }
  });

  it('目录不存在 → 200 { usage: directory }', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: join(photosDir, 'no-such-dir') },
    });
    expect(response.status).toBe(200);
    expect(response.json()).toMatchObject({
      ok: false,
      errorKind: 'usage',
      usage: { arg: 'directory' },
    });
  });

  it('目录是文件 → 200 { usage: directory }', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: join(root, 'project.json') },
    });
    expect(response.status).toBe(200);
    expect(response.json()).toMatchObject({ ok: false, errorKind: 'usage' });
  });

  it('过滤：只列能读出元数据的图片；已移除 .avif，默认不扫子目录', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: photosDir },
    });
    expect(response.status).toBe(200);
    const envelope = response.json() as ScanEnvelope;
    expect(envelope.ok).toBe(true);
    // 扩展名命中：fresh-a/fresh-b/dup/fake 四张 png = 4；.avif、txt 与子目录不算。
    expect(envelope.value?.total).toBe(4);
    const names = envelope.value?.candidates.map((candidate) => candidate.fileName);
    expect(names).toEqual(['dup.png', 'fresh-a.png', 'fresh-b.png']);
  });

  it('recursive: true 时递归包含子目录内的图片', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: photosDir, recursive: true },
    });
    expect(response.status).toBe(200);
    const envelope = response.json() as ScanEnvelope;
    expect(envelope.ok).toBe(true);
    // 顶层 4 张 png + sub/inner.png = 5；broken.avif 依然排除。
    expect(envelope.value?.total).toBe(5);
    const names = envelope.value?.candidates.map((candidate) => candidate.fileName);
    expect(names).toEqual(['dup.png', 'fresh-a.png', 'fresh-b.png', 'inner.png']);
  });

  it('候选字段：sha256 / 字节 / 尺寸 / mime 与盘上文件一致', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: photosDir },
    });
    const envelope = response.json() as ScanEnvelope;
    const freshA = envelope.value?.candidates.find((c) => c.fileName === 'fresh-a.png');
    expect(freshA).toBeDefined();
    const file = join(photosDir, 'fresh-a.png');
    expect(freshA?.sha256).toBe(await sha256File(file));
    expect(freshA?.bytes).toBe((await stat(file)).size);
    expect(freshA?.width).toBe(8);
    expect(freshA?.height).toBe(8);
    expect(freshA?.mime).toBe('image/png');
    expect(freshA?.duplicateOf).toBeNull();
  });

  it('重复标记：与 assets.json 现有素材同指纹 → duplicateOf = 该 asset id', async () => {
    const response = await api(server, 'POST', '/api/import/scan', {
      body: { directory: photosDir },
    });
    const envelope = response.json() as ScanEnvelope;
    const dup = envelope.value?.candidates.find((c) => c.fileName === 'dup.png');
    expect(dup?.duplicateOf).toBe(fixtureFirstAsset.id);
  });
});

interface ApplyEnvelope {
  ok: boolean;
  errorKind?: string;
  lock?: Record<string, unknown> | null;
}

describe('POST /api/import/apply（真实锁冲突；版本门见 import-write-guard.test.ts）', () => {
  it('.lock 被他人持有 → 200 { errorKind: locked }，assets.json 一个字节不动', async () => {
    const lockFile = join(root, '.lock');
    await writeFile(
      lockFile,
      JSON.stringify({
        pid: 999_999,
        host: 'OTHER-HOST',
        startedAt: '2026-10-17T00:00:00.000Z',
        appVersion: '0.0.0-other',
        mode: 'process',
      }),
      'utf8',
    );
    const before = await readFile(join(root, 'content', 'assets.json'), 'utf8');
    try {
      const fresh = await freshDir('import-photos-locked');
      await mkdir(fresh, { recursive: true });
      await writeFile(join(fresh, 'locked.png'), makePng(8, 8, 66));
      const response = await api(server, 'POST', '/api/import/apply', {
        body: { directory: fresh, files: [join(fresh, 'locked.png')], createWorks: false },
      });
      expect(response.status).toBe(200);
      const envelope = response.json() as ApplyEnvelope;
      expect(envelope.ok).toBe(false);
      expect(envelope.errorKind).toBe('locked');
      expect(envelope.lock).toMatchObject({ pid: 999_999, host: 'OTHER-HOST' });
      expect(await readFile(join(root, 'content', 'assets.json'), 'utf8')).toBe(before);
    } finally {
      await rm(lockFile, { force: true });
    }
  });
});

describe('导入期缩略图后台补全（性能批，站长 2026-10-26 拍板；直调，不经过版本门）', () => {
  it('completePublicVariants 对缺原件的条目按张计数失败、不打断其余', async () => {
    const { completePublicVariants } = await import('../../../../apps/studio/src/server/import.js');
    const summary = await completePublicVariants(root, [
      {
        assetId: 'x',
        sha256: 'a'.repeat(64),
        originalPath: 'assets/originals/gone.png',
        workId: null,
      },
    ]);
    expect(summary).toEqual({ completed: 0, failed: 1 });
  });
});
