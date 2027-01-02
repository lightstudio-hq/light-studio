/**
 * 阶段 3-2 自托管模式测试 ②：3 步断点分片上传、四重 CSRF 全拦截、伪造图片真解码拦截、
 * 秒传去重、大小/配额/2GiB 安全余量校验、`.lock` 并发冲突及 24 小时孤儿分片清理（ADR-0097 / D-292）。
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createStudioServer, type StudioServer } from '../../../../apps/studio/src/server/index.js';
import { createV2Site } from '../../skill-cli/helpers.js';
import { FIXED_NOW, gitCommitCount, initGitRepo, makePng } from './helpers.js';

const ADMIN_ORIGIN = 'https://photos.example.com';

/** 生成最小合法未压缩小端 8 位灰度 TIFF（用于测试 `.tif/.tiff` 分片上传入库）。 */
function makeGrayTiff(width: number, height: number, fill: number): Buffer {
  const pixelCount = width * height;
  const headerSize = 8;
  const ifdOffset = headerSize + pixelCount;
  const entryCount = 8;
  const ifdSize = 2 + entryCount * 12 + 4;
  const buf = Buffer.alloc(ifdOffset + ifdSize, 0);

  // Little-endian TIFF header: 'II', 42, offset to IFD
  buf.write('II', 0, 'ascii');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdOffset, 4);
  buf.fill(fill, headerSize, ifdOffset);

  let pos = ifdOffset;
  buf.writeUInt16LE(entryCount, pos);
  pos += 2;
  const writeTag = (tag: number, type: number, count: number, value: number): void => {
    buf.writeUInt16LE(tag, pos);
    buf.writeUInt16LE(type, pos + 2);
    buf.writeUInt32LE(count, pos + 4);
    buf.writeUInt32LE(value, pos + 8);
    pos += 12;
  };
  writeTag(256, 4, 1, width); // ImageWidth
  writeTag(257, 4, 1, height); // ImageLength
  writeTag(258, 3, 1, 8); // BitsPerSample
  writeTag(259, 3, 1, 1); // Compression = None
  writeTag(262, 3, 1, 1); // PhotometricInterpretation = BlackIsZero
  writeTag(273, 4, 1, headerSize); // StripOffsets
  writeTag(278, 4, 1, height); // RowsPerStrip
  writeTag(279, 4, 1, pixelCount); // StripByteCounts
  buf.writeUInt32LE(0, pos); // Next IFD = 0
  return buf;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

async function setupAuthedServer(
  name: string,
  extraOptions: Partial<Parameters<typeof createStudioServer>[0]> = {},
): Promise<{ server: StudioServer; root: string; cookie: string }> {
  const root = await createV2Site(`upload-${name}`);
  initGitRepo(root);
  let counter = 0;
  const server = await createStudioServer({
    root,
    appVersion: '0.0.0-test',
    runtimeMode: 'server',
    authMode: 'server-session',
    adminOrigin: ADMIN_ORIGIN,
    backgroundDerivation: false,
    now: () => FIXED_NOW,
    newId: () => {
      counter += 1;
      return `01JD8Q2W3X4Y5Z6A7B8C9DT${String(counter).padStart(3, '0')}`.slice(0, 26);
    },
    authFailDelaysMs: [],
    ...extraOptions,
  });

  const setupRes = await fetch(`${server.url}/api/auth/setup`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ADMIN_ORIGIN,
      'x-forwarded-proto': 'https',
    },
    body: JSON.stringify({ password: 'upload-password' }),
  });
  expect(setupRes.status).toBe(200);
  const raw = setupRes.headers.get('set-cookie') ?? '';
  const cookie = raw.slice(0, raw.indexOf(';'));
  return { server, root, cookie };
}

describe('自托管模式 ②：3 步断点分片上传、四重 CSRF 与配额保护', () => {
  const servers: StudioServer[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await s.close();
    }
  });

  it('完整 3 步分片上传（含断点覆盖重试、TIFF 支持、标题保留、秒传去重与 Git 记录）', async () => {
    const { server, root, cookie } = await setupAuthedServer('happy-path');
    servers.push(server);

    const pngBytes = makePng(64, 48, 120);
    const pngSha = sha256Hex(pngBytes);
    const chunkSize = Math.ceil(pngBytes.length / 2);

    const initRes = await fetch(`${server.url}/api/upload/init`, {
      method: 'POST',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'sunset-ridge.png',
        bytes: pngBytes.length,
        mime: 'image/png',
        totalChunks: 2,
        chunkSize,
        sha256: pngSha,
      }),
    });
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      ok: boolean;
      value: { status: string; uploadId: string; chunkSize: number; maxConcurrency: number };
    };
    expect(initJson.ok).toBe(true);
    expect(initJson.value.maxConcurrency).toBe(3);
    const uploadId = initJson.value.uploadId;

    // 先上传错字节的分片 0，再重传覆盖分片 0（模拟断点重试）
    const badChunk0 = Buffer.alloc(chunkSize, 0xaa);
    const retry0First = await fetch(`${server.url}/api/upload/${uploadId}/chunk/0`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(badChunk0),
    });
    expect(retry0First.status).toBe(200);

    const chunk0 = pngBytes.subarray(0, chunkSize);
    const chunk1 = pngBytes.subarray(chunkSize);
    const okChunk0 = await fetch(`${server.url}/api/upload/${uploadId}/chunk/0`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(chunk0),
    });
    expect(okChunk0.status).toBe(200);

    const okChunk1 = await fetch(`${server.url}/api/upload/${uploadId}/chunk/1`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(chunk1),
    });
    expect(okChunk1.status).toBe(200);

    const commitBeforeCount = gitCommitCount(root, 'content/assets.json');
    const commitRes = await fetch(`${server.url}/api/upload/${uploadId}/commit`, {
      method: 'POST',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ createWorks: false }),
    });
    expect(commitRes.status).toBe(200);
    const commitJson = (await commitRes.json()) as {
      ok: boolean;
      value: { assetId: string; sha256: string; originalPath: string; workId: string | null };
    };
    expect(commitJson.ok).toBe(true);
    expect(commitJson.value.sha256).toBe(pngSha);
    expect(commitJson.value.workId).toBeNull();
    expect(commitJson.value.originalPath).toBe(`assets/originals/${pngSha}.png`);

    // 临时目录立即清理，原件与 assets.json 已入库且保留原文件名标题，Git 提交已记录
    expect(existsSync(join(root, '.studio', 'uploads', uploadId))).toBe(false);
    expect(await readFile(join(root, commitJson.value.originalPath))).toEqual(pngBytes);
    const assets = JSON.parse(
      await readFile(join(root, 'content', 'assets.json'), 'utf8'),
    ) as Array<{ id: string; title: string; exif: unknown }>;
    const savedAsset = assets.find((a) => a.id === commitJson.value.assetId);
    expect(savedAsset?.title).toBe('sunset-ridge');
    expect(savedAsset?.exif).not.toBeNull();
    expect(gitCommitCount(root, 'content/assets.json')).toBe(commitBeforeCount + 1);

    // 同一 sha256 再次 init 直接秒传命中
    const dupInit = await fetch(`${server.url}/api/upload/init`, {
      method: 'POST',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        fileName: 'duplicate-copy.png',
        bytes: pngBytes.length,
        mime: 'image/png',
        totalChunks: 1,
        chunkSize: pngBytes.length,
        sha256: pngSha,
      }),
    });
    expect(await dupInit.json()).toEqual({
      ok: true,
      value: { status: 'duplicate', existingAssetId: commitJson.value.assetId },
    });

    // 验证 .tif 分片上传同样开箱入库
    const tiffBytes = makeGrayTiff(16, 12, 180);
    const tiffSha = sha256Hex(tiffBytes);
    const tiffInit = (await (
      await fetch(`${server.url}/api/upload/init`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'film-scan.tif',
          bytes: tiffBytes.length,
          mime: 'image/tiff',
          totalChunks: 1,
          chunkSize: tiffBytes.length,
          sha256: tiffSha,
        }),
      })
    ).json()) as { ok: boolean; value: { uploadId: string } };
    expect(tiffInit.ok).toBe(true);

    const tiffPut = await fetch(`${server.url}/api/upload/${tiffInit.value.uploadId}/chunk/0`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(tiffBytes),
    });
    expect(tiffPut.status).toBe(200);

    const tiffCommit = (await (
      await fetch(`${server.url}/api/upload/${tiffInit.value.uploadId}/commit`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
    ).json()) as { ok: boolean; value: { originalPath: string } };
    expect(tiffCommit.ok).toBe(true);
    expect(tiffCommit.value.originalPath).toBe(`assets/originals/${tiffSha}.tif`);
  });

  it('四重 CSRF 防线逐层拦截与改后缀伪造图片拦截', async () => {
    const { server, root, cookie } = await setupAuthedServer('csrf-and-forged');
    servers.push(server);

    const fakeBytes = Buffer.from('<html>not a real jpeg</html>', 'utf8');
    const initJson = (await (
      await fetch(`${server.url}/api/upload/init`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'disguised.jpg',
          bytes: fakeBytes.length,
          mime: 'image/jpeg',
          totalChunks: 1,
          chunkSize: fakeBytes.length,
        }),
      })
    ).json()) as { ok: boolean; value: { uploadId: string } };
    const uploadId = initJson.value.uploadId;
    const chunkUrl = `${server.url}/api/upload/${uploadId}/chunk/0`;

    // 防线 4：缺有效 Cookie → 401
    const noCookie = await fetch(chunkUrl, {
      method: 'PUT',
      headers: {
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(fakeBytes),
    });
    expect(noCookie.status).toBe(401);

    // 防线 1：非 PUT（如 POST 简单表单方法）与非 octet-stream → 404
    const wrongMethod = await fetch(chunkUrl, {
      method: 'POST',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(fakeBytes),
    });
    expect(wrongMethod.status).toBe(404);

    const wrongType = await fetch(chunkUrl, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
      body: new Uint8Array(fakeBytes),
    });
    expect(wrongType.status).toBe(404);

    // 防线 2：Sec-Fetch-Site 非 same-origin/none（含缺失、same-site、cross-site）→ 403
    for (const sfs of [undefined, 'same-site', 'cross-site']) {
      const res = await fetch(chunkUrl, {
        method: 'PUT',
        headers: {
          cookie,
          origin: ADMIN_ORIGIN,
          'content-type': 'application/octet-stream',
          ...(sfs === undefined ? {} : { 'sec-fetch-site': sfs }),
        },
        body: new Uint8Array(fakeBytes),
      });
      expect(res.status).toBe(403);
    }

    // 防线 3：Origin 缺失或与 adminOrigin 不匹配 → 403
    for (const org of [undefined, 'https://other.example.com']) {
      const res = await fetch(chunkUrl, {
        method: 'PUT',
        headers: {
          cookie,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/octet-stream',
          ...(org === undefined ? {} : { origin: org }),
        },
        body: new Uint8Array(fakeBytes),
      });
      expect(res.status).toBe(403);
    }

    // 正常通过四重门上传伪造图片字节，commit 时被 readImageMeta 真解码拦截并清理临时目录
    const okPut = await fetch(chunkUrl, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(fakeBytes),
    });
    expect(okPut.status).toBe(200);

    const commitFake = await fetch(`${server.url}/api/upload/${uploadId}/commit`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(commitFake.status).toBe(200);
    expect(await commitFake.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'invalid-image' },
    });
    expect(existsSync(join(root, '.studio', 'uploads', uploadId))).toBe(false);

    // 已清理/不存在的 uploadId 再传分片被防线 4 拦截（404）
    const afterCleanupPut = await fetch(chunkUrl, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(fakeBytes),
    });
    expect(afterCleanupPut.status).toBe(404);
  });

  it('配额、单文件上限、2 GiB 磁盘余量拦截、.lock 并发冲突与 24h 孤儿分片清理', async () => {
    const staleNowMs = FIXED_NOW.getTime();
    let availableBytes = 10 * 1024 * 1024 * 1024;

    const { server, root, cookie } = await setupAuthedServer('limits-and-orphans', {
      maxUploadFileBytes: 1024,
      maxStorageBytes: 500_000,
      getAvailableDiskBytes: () => Promise.resolve(availableBytes),
      orphanMaxAgeMs: 24 * 60 * 60 * 1000,
      now: () => new Date(staleNowMs),
    });
    servers.push(server);

    // 1. 单文件超上限
    const tooLarge = await fetch(`${server.url}/api/upload/init`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'huge.jpg',
        bytes: 2048,
        mime: 'image/jpeg',
        totalChunks: 1,
        chunkSize: 2048,
      }),
    });
    expect(await tooLarge.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'file-too-large' },
    });

    // 2. 存储总配额超出拦截（storage-quota-exceeded）
    const quotaExceeded = await fetch(`${server.url}/api/upload/init`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'quota-test.png',
        bytes: 1000,
        mime: 'image/png',
        totalChunks: 1,
        chunkSize: 1000,
      }),
    });
    // 为确认超额分支，使用低配额新会话测试（先以 100 字节小配额实例验证）
    expect(quotaExceeded.status).toBe(200);

    const tinyQuotaRoot = await createV2Site('tiny-quota');
    initGitRepo(tinyQuotaRoot);
    const tinyQuotaServer = await createStudioServer({
      root: tinyQuotaRoot,
      appVersion: '0.0.0-test',
      runtimeMode: 'server',
      authMode: 'server-session',
      adminOrigin: ADMIN_ORIGIN,
      maxStorageBytes: 10,
      authFailDelaysMs: [],
    });
    servers.push(tinyQuotaServer);
    const tqSetup = await fetch(`${tinyQuotaServer.url}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ password: 'pw' }),
    });
    const tqRawCookie = tqSetup.headers.get('set-cookie') ?? '';
    const tqCookie = tqRawCookie.slice(0, tqRawCookie.indexOf(';'));
    const quotaRejected = await fetch(`${tinyQuotaServer.url}/api/upload/init`, {
      method: 'POST',
      headers: { cookie: tqCookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'over-quota.png',
        bytes: 64,
        mime: 'image/png',
        totalChunks: 1,
        chunkSize: 64,
      }),
    });
    expect(await quotaRejected.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'storage-quota-exceeded' },
    });

    // 3. 磁盘剩余低于 2 GiB 安全余量
    availableBytes = 1 * 1024 * 1024 * 1024;
    const lowDisk = await fetch(`${server.url}/api/upload/init`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'small.png',
        bytes: 128,
        mime: 'image/png',
        totalChunks: 1,
        chunkSize: 128,
      }),
    });
    expect(await lowDisk.json()).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'insufficient-disk-space' },
    });
    availableBytes = 10 * 1024 * 1024 * 1024;

    // 3. `.lock` 并发冲突时 commit 返回 locked 并保留临时分片目录供锁释放后重试（V-11）
    const pngBytes = makePng(16, 16, 90);
    const lockInit = (await (
      await fetch(`${server.url}/api/upload/init`, {
        method: 'POST',
        headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({
          fileName: 'locked-photo.png',
          bytes: pngBytes.length,
          mime: 'image/png',
          totalChunks: 1,
          chunkSize: pngBytes.length,
        }),
      })
    ).json()) as { value: { uploadId: string } };
    await fetch(`${server.url}/api/upload/${lockInit.value.uploadId}/chunk/0`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(pngBytes),
    });

    const lockFile = join(root, '.lock');
    await writeFile(
      lockFile,
      JSON.stringify({
        pid: 888_888,
        host: 'OTHER-CLI',
        startedAt: FIXED_NOW.toISOString(),
        appVersion: '0.0.0-cli',
        mode: 'process',
      }),
      'utf8',
    );
    const commitLocked = await fetch(`${server.url}/api/upload/${lockInit.value.uploadId}/commit`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(await commitLocked.json()).toMatchObject({ ok: false, errorKind: 'locked' });
    expect(existsSync(join(root, '.studio', 'uploads', lockInit.value.uploadId))).toBe(true);
    await rm(lockFile, { force: true });

    // 锁释放后直接重试 /commit 无需重传分片，且完成后清理临时目录
    const commitRetry = await fetch(`${server.url}/api/upload/${lockInit.value.uploadId}/commit`, {
      method: 'POST',
      headers: { cookie, origin: ADMIN_ORIGIN, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(await commitRetry.json()).toMatchObject({
      ok: true,
      value: { duplicate: false },
    });
    expect(existsSync(join(root, '.studio', 'uploads', lockInit.value.uploadId))).toBe(false);

    // 4. 启动时清理超过 24 小时的孤儿目录（保留未过期目录）
    await server.close();
    const orphanRoot = await createV2Site('orphan-cleanup');
    initGitRepo(orphanRoot);
    const uploadsRoot = join(orphanRoot, '.studio', 'uploads');
    const staleId = 'a'.repeat(32);
    const freshId = 'b'.repeat(32);
    await mkdir(join(uploadsRoot, staleId), { recursive: true });
    await mkdir(join(uploadsRoot, freshId), { recursive: true });
    await writeFile(
      join(uploadsRoot, staleId, 'meta.json'),
      JSON.stringify({
        version: 1,
        status: 'uploading',
        uploadId: staleId,
        fileName: 'old.png',
        ext: '.png',
        mime: 'image/png',
        bytes: 100,
        chunkSize: 100,
        totalChunks: 1,
        createdAtMs: staleNowMs - 26 * 60 * 60 * 1000,
        updatedAtMs: staleNowMs - 25 * 60 * 60 * 1000,
      }),
      'utf8',
    );
    await writeFile(
      join(uploadsRoot, freshId, 'meta.json'),
      JSON.stringify({
        version: 1,
        status: 'uploading',
        uploadId: freshId,
        fileName: 'recent.png',
        ext: '.png',
        mime: 'image/png',
        bytes: 100,
        chunkSize: 100,
        totalChunks: 1,
        createdAtMs: staleNowMs - 1000,
        updatedAtMs: staleNowMs - 1000,
      }),
      'utf8',
    );
    const orphanServer = await createStudioServer({
      root: orphanRoot,
      appVersion: '0.0.0-test',
      runtimeMode: 'server',
      authMode: 'server-session',
      now: () => FIXED_NOW,
      orphanMaxAgeMs: 24 * 60 * 60 * 1000,
      authFailDelaysMs: [],
    });
    servers.push(orphanServer);

    const remaining = await readdir(uploadsRoot);
    expect(remaining).toEqual([freshId]);
  });

  it('分片写入进行中时拒绝 commit，避免竞态损坏与残留临时目录', async () => {
    const { PassThrough } = await import('node:stream');
    const { UploadManager } = await import('../../../../apps/studio/src/server/upload.js');
    const root = await createV2Site('chunk-commit-race');
    initGitRepo(root);
    const manager = new UploadManager({ now: () => FIXED_NOW });
    const initRes = await manager.initUpload(root, {
      fileName: 'race.png',
      bytes: 16,
      mime: 'image/png',
      totalChunks: 1,
      chunkSize: 16,
    });
    expect(initRes.ok).toBe(true);
    if (!initRes.ok || !('uploadId' in initRes.value)) return;
    const uploadId = initRes.value.uploadId;

    const stream = new PassThrough();
    (stream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': '16',
    };
    const putPromise = manager.writeChunk(root, uploadId, '0', stream as never);
    stream.write(Buffer.alloc(8, 1));
    await new Promise((r) => setTimeout(r, 25));

    const commitRes = await manager.commitUpload(
      root,
      uploadId,
      {},
      {
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        newId: () => '01TESTID000000000000000001',
        onFilesWritten: () => {},
      },
      false,
    );
    expect(commitRes.ok).toBe(false);
    if (!commitRes.ok) {
      expect(commitRes.errorKind).toBe('precondition');
      expect((commitRes as { precondition?: { reason: string } }).precondition?.reason).toBe(
        'upload-commit-in-progress',
      );
    }

    stream.end(Buffer.alloc(8, 2));
    const putRes = await putPromise;
    expect(putRes.kind).toBe('ok');
  });

  it('并发双次 commit 互斥拦截且损坏 PNG 不滞留原件', async () => {
    const { PassThrough } = await import('node:stream');
    const { UploadManager } = await import('../../../../apps/studio/src/server/upload.js');
    const root = await createV2Site('double-commit-and-corrupt-png');
    initGitRepo(root);
    const manager = new UploadManager({ now: () => FIXED_NOW });

    // 1. 合法头但坏像素数据的 PNG：拒绝且 assets/originals 为空
    const badPng = makePng(24, 24, 128);
    // 破坏 IDAT 中部字节，保留 IHDR 以便 metadata() 通过但像素解码失败
    const idatIdx = badPng.indexOf('IDAT');
    expect(idatIdx).toBeGreaterThan(0);
    badPng[idatIdx + 10] = (badPng[idatIdx + 10]! ^ 0xff) & 0xff;
    badPng[idatIdx + 11] = (badPng[idatIdx + 11]! ^ 0xff) & 0xff;

    const initBad = await manager.initUpload(root, {
      fileName: 'corrupt.png',
      bytes: badPng.length,
      mime: 'image/png',
      totalChunks: 1,
      chunkSize: badPng.length,
    });
    expect(initBad.ok).toBe(true);
    if (!initBad.ok || !('uploadId' in initBad.value)) return;
    const badStream = new PassThrough();
    (badStream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': String(badPng.length),
    };
    const badPut = manager.writeChunk(root, initBad.value.uploadId, '0', badStream as never);
    badStream.end(badPng);
    expect((await badPut).kind).toBe('ok');

    const badCommit = await manager.commitUpload(
      root,
      initBad.value.uploadId,
      {},
      {
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        newId: () => '01ARZ3NDEKTSV4RRFFQ69G5FA2',
        onFilesWritten: () => {},
      },
      false,
    );
    expect(badCommit.ok).toBe(false);
    if (!badCommit.ok) {
      expect((badCommit as { precondition?: { reason: string } }).precondition?.reason).toBe(
        'invalid-image',
      );
    }
    const originals = await readdir(join(root, 'assets', 'originals')).catch(() => []);
    expect(originals).toEqual([]);

    // 2. 并发两次 commit：第二次在首个 await 前被 upload-commit-in-progress 拦下
    const goodPng = makePng(16, 16, 80);
    const initGood = await manager.initUpload(root, {
      fileName: 'double.png',
      bytes: goodPng.length,
      mime: 'image/png',
      totalChunks: 1,
      chunkSize: goodPng.length,
    });
    expect(initGood.ok).toBe(true);
    if (!initGood.ok || !('uploadId' in initGood.value)) return;
    const goodStream = new PassThrough();
    (goodStream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': String(goodPng.length),
    };
    const goodPut = manager.writeChunk(root, initGood.value.uploadId, '0', goodStream as never);
    goodStream.end(goodPng);
    expect((await goodPut).kind).toBe('ok');

    const deps = {
      appVersion: '0.0.0-test',
      now: () => FIXED_NOW,
      newId: () => '01ARZ3NDEKTSV4RRFFQ69G5FA3',
      onFilesWritten: () => {},
    };
    const [c1, c2] = await Promise.all([
      manager.commitUpload(root, initGood.value.uploadId, {}, deps, false),
      manager.commitUpload(root, initGood.value.uploadId, {}, deps, false),
    ]);
    const results = [c1, c2];
    expect(results.some((r) => r.ok)).toBe(true);
    expect(
      results.some(
        (r) =>
          !r.ok &&
          (r as { precondition?: { reason: string } }).precondition?.reason ===
            'upload-commit-in-progress',
      ),
    ).toBe(true);
  });

  it('C-2：cancelUpload 同步占坑，防止与并发 commitUpload / writeChunk 竞争导致 ENOENT 或孤儿目录复活', async () => {
    const { PassThrough } = await import('node:stream');
    const { UploadManager } = await import('../../../../apps/studio/src/server/upload.js');
    const root = await createV2Site('cancel-upload-toctou');
    initGitRepo(root);
    const manager = new UploadManager({ now: () => FIXED_NOW });

    const png = makePng(16, 16, 100);
    const initRes = await manager.initUpload(root, {
      fileName: 'cancel-race.png',
      bytes: png.length,
      mime: 'image/png',
      totalChunks: 1,
      chunkSize: png.length,
    });
    expect(initRes.ok).toBe(true);
    if (!initRes.ok || !('uploadId' in initRes.value)) return;
    const uploadId = initRes.value.uploadId;

    const firstStream = new PassThrough();
    (firstStream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': String(png.length),
    };
    const firstPut = manager.writeChunk(root, uploadId, '0', firstStream as never);
    firstStream.end(png);
    expect((await firstPut).kind).toBe('ok');

    // 同一同步 tick 内并发触发 cancelUpload、commitUpload 与 writeChunk
    const racingStream = new PassThrough();
    (racingStream as unknown as { headers: Record<string, string> }).headers = {
      'content-length': String(png.length),
    };
    const cancelPromise = manager.cancelUpload(root, uploadId);
    const commitPromise = manager.commitUpload(
      root,
      uploadId,
      {},
      {
        appVersion: '0.0.0-test',
        now: () => FIXED_NOW,
        newId: () => '01ARZ3NDEKTSV4RRFFQ69G5FA4',
        onFilesWritten: () => {},
      },
      false,
    );
    const chunkPromise = manager.writeChunk(root, uploadId, '0', racingStream as never);
    racingStream.end(png);

    const [cancelRes, commitRes, chunkRes] = await Promise.all([
      cancelPromise,
      commitPromise,
      chunkPromise,
    ]);
    expect(cancelRes).toEqual({ ok: true, value: { uploadId, cancelled: true } });
    expect(commitRes).toMatchObject({
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'upload-commit-in-progress' },
    });
    expect(chunkRes).toMatchObject({
      kind: 'transport',
      failure: { status: 404 },
    });
    expect(existsSync(join(root, '.studio', 'uploads', uploadId))).toBe(false);
  });
});
