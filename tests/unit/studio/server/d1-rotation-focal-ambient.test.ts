import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { ProjectV2Schema } from '../../../../packages/core-schema/src/index.js';
import { sha256File } from '../../../../packages/media/src/index.js';
import { publicDirPath, writeProjectV2 } from '../../../../packages/project-io/src/index.js';
import { createStudioServer } from '../../../../apps/studio/src/server/index.js';
import { createHttpClient } from '../../../../apps/studio/src/ui/data/client.js';
import {
  resolveAssetFocalPoint,
  resolveAssetRotation,
  resolveDefaultLightbox,
  resolveEffectiveAssetDimensions,
} from '../../../../apps/studio/src/ui/data/mapping.js';
import { sharp } from '../../media/helpers/scratch.js';
import {
  api,
  BUILTIN_TEMPLATES,
  FIXED_NOW,
  freshDir,
  initGitRepo,
  startServerOnTypical,
  stopServer,
  TYPICAL_FIXTURE,
  type StudioServer,
} from './helpers.js';

const SERIES_WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const MEMBER_A = '01JD8Q2W3X4Y5Z6A7B8C9DA001';
const MEMBER_B = '01JD8Q2W3X4Y5Z6A7B8C9DA002';
const MEMBER_C = '01JD8Q2W3X4Y5Z6A7B8C9DA003';

function makeV2Project(): Parameters<typeof writeProjectV2>[1] {
  return {
    schemaVersion: 2,
    site: {
      name: 'D1 Studio Media Plumbing',
      author: '林晚',
      sourceLocale: 'zh-CN',
      locales: ['zh-CN', 'en'],
      styleFamily: null,
      favicon: null,
      footer: { 'zh-CN': '' },
      basePath: '',
    },
    settings: { params: { enabled: true } },
    navigation: [],
    addresses: { 'zh-CN': { ['01JD8Q2W3X4Y5Z6A7B8C9DP001']: 'index' } },
  };
}

/** Creates a 1200x800 image with a distinct red top half and blue bottom half. */
async function writeDualToneLandscapePng(
  targetPath: string,
  width = 1200,
  height = 800,
): Promise<void> {
  const halfH = Math.floor(height / 2);
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const isTop = y < halfH;
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      if (isTop) {
        raw[idx] = 230;
        raw[idx + 1] = 40;
        raw[idx + 2] = 50;
      } else {
        raw[idx] = 40;
        raw[idx + 1] = 85;
        raw[idx + 2] = 230;
      }
    }
  }
  await sharp(raw, { raw: { width, height, channels: 3 } })
    .png()
    .toFile(targetPath);
}

async function fetchImageBinary(
  server: StudioServer,
  path: string,
): Promise<{
  readonly status: number;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly etag: string;
  readonly bytes: Buffer;
}> {
  const res = await fetch(`${server.url}${path}`, {
    headers: { 'x-psb-token': server.token },
  });
  return {
    status: res.status,
    contentType: res.headers.get('content-type') ?? '',
    cacheControl: res.headers.get('cache-control') ?? '',
    etag: res.headers.get('etag') ?? '',
    bytes: Buffer.from(await res.arrayBuffer()),
  };
}

describe('D1 Studio server rotation, focalPoint, ambientColors, defaultLightbox & series work save', () => {
  it('imports with ambientColors, rotates 90° with immediate variant rebuild & fallback safety, and restores 0° + null focalPoint', async () => {
    const { server, root } = await startServerOnTypical('d1-studio-asset-rot');
    const incomingDir = await freshDir('d1-incoming-photos');
    try {
      await writeProjectV2(root, makeV2Project());
      initGitRepo(root);
      // Open project after git init so import history preflight sees clean repo
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      const photoPath = join(incomingDir, 'horizon-1200x800.png');
      await writeDualToneLandscapePng(photoPath, 1200, 800);

      const importRes = await api(server, 'POST', '/api/import/apply', {
        body: {
          directory: incomingDir,
          files: ['horizon-1200x800.png'],
          createWorks: false,
        },
      });
      const importedEnvelope = importRes.json() as {
        ok: boolean;
        value: {
          imported: readonly { assetId: string; sha256: string; originalPath: string }[];
        };
      };
      expect(importedEnvelope.ok).toBe(true);
      const imported = importedEnvelope.value.imported[0]!;
      expect(imported).toBeDefined();

      const absOriginal = join(root, imported.originalPath);
      const originalShaBefore = await sha256File(absOriginal);

      // Verify initial GET /api/content/asset/:id & GET /api/state projection
      const detail0 = (
        await api(server, 'GET', `/api/content/asset/${imported.assetId}`)
      ).json() as {
        ok: boolean;
        value: {
          width: number;
          height: number;
          rawWidth: number;
          rawHeight: number;
          rotation: number;
          focalPoint?: { x: number; y: number };
          ambientColors?: { top: string; bottom: string };
        };
      };
      expect(detail0.ok).toBe(true);
      expect(detail0.value).toMatchObject({
        width: 1200,
        height: 800,
        rawWidth: 1200,
        rawHeight: 800,
        rotation: 0,
      });
      expect(detail0.value.focalPoint).toBeUndefined();
      expect(detail0.value.ambientColors?.top).toMatch(/^#[0-9a-f]{6}$/u);
      expect(detail0.value.ambientColors?.bottom).toMatch(/^#[0-9a-f]{6}$/u);
      const initialAmbient = detail0.value.ambientColors!;

      // Save rotation: 90 and focalPoint: { x: 0.25, y: 0.35 }
      const saveRot90 = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'asset',
          id: imported.assetId,
          patch: {
            rotation: 90,
            focalPoint: { x: 0.25, y: 0.35 },
          },
        },
      });
      expect(saveRot90.json()).toMatchObject({ ok: true });

      // Original file in assets/originals/ must remain 100% untouched
      expect(await sha256File(absOriginal)).toBe(originalShaBefore);

      // GET /api/state projects effective portrait dimensions (800x1200) while preserving rawWidth/rawHeight (1200x800)
      const state90 = (await api(server, 'GET', '/api/state')).json() as {
        ok: boolean;
        value: {
          assets: readonly {
            id: string;
            width: number;
            height: number;
            rawWidth: number;
            rawHeight: number;
            rotation: number;
            focalPoint?: { x: number; y: number };
            ambientColors?: { top: string; bottom: string };
          }[];
        };
      };
      const stateAsset90 = state90.value.assets.find((a) => a.id === imported.assetId)!;
      expect(stateAsset90).toMatchObject({
        width: 800,
        height: 1200,
        rawWidth: 1200,
        rawHeight: 800,
        rotation: 90,
        focalPoint: { x: 0.25, y: 0.35 },
      });
      expect(stateAsset90.ambientColors).toBeDefined();
      // Rotating a top-red/bottom-blue image by 90° changes top/bottom averages to mixed purple
      expect(stateAsset90.ambientColors?.top).not.toBe(initialAmbient.top);

      // GET /api/asset/:id/image?width=480 immediately serves freshly rebuilt portrait WebP with private, no-cache
      const img90 = await fetchImageBinary(
        server,
        `/api/asset/${imported.assetId}/image?width=480`,
      );
      expect(img90.status).toBe(200);
      expect(img90.contentType).toBe('image/webp');
      expect(img90.cacheControl).toBe('private, no-cache');
      const img90Meta = await sharp(img90.bytes).metadata();
      expect(img90Meta.width).toBe(480);
      expect(img90Meta.height).toBe(720);

      // Delete assets/public/<sha256>/ to verify missing-variant fallback NEVER leaks unrotated original bytes!
      await rm(join(publicDirPath(root), imported.sha256), { recursive: true, force: true });
      const fallback90 = await fetchImageBinary(
        server,
        `/api/asset/${imported.assetId}/image?width=480`,
      );
      expect(fallback90.status).toBe(200);
      expect(fallback90.contentType).toBe('image/webp');
      expect(fallback90.cacheControl).toBe('private, no-cache');
      const fallback90Meta = await sharp(fallback90.bytes).metadata();
      expect(fallback90Meta.width).toBe(480);
      expect(fallback90Meta.height).toBe(720);

      // Reset rotation: 0 and focalPoint: null
      const saveReset = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'asset',
          id: imported.assetId,
          patch: {
            rotation: 0,
            focalPoint: null,
          },
        },
      });
      expect(saveReset.json()).toMatchObject({ ok: true });

      const detailRestored = (
        await api(server, 'GET', `/api/content/asset/${imported.assetId}`)
      ).json() as {
        ok: boolean;
        value: Record<string, unknown>;
      };
      expect(detailRestored.value).toMatchObject({
        width: 1200,
        height: 800,
        rawWidth: 1200,
        rawHeight: 800,
        rotation: 0,
        ambientColors: initialAmbient,
      });
      expect('focalPoint' in detailRestored.value).toBe(false);

      const imgRestored = await fetchImageBinary(
        server,
        `/api/asset/${imported.assetId}/image?width=480`,
      );
      expect(imgRestored.status).toBe(200);
      const restoredMeta = await sharp(imgRestored.bytes).metadata();
      expect(restoredMeta.width).toBe(480);
      expect(restoredMeta.height).toBe(320);
      expect(await sha256File(absOriginal)).toBe(originalShaBefore);
    } finally {
      await stopServer(server, root);
      await rm(incomingDir, { recursive: true, force: true });
    }
  });

  it('saves project settings.defaultLightbox and reads it back via GET /api/state (defaulting to false)', async () => {
    const { server, root } = await startServerOnTypical('d1-studio-default-lightbox');
    try {
      await writeProjectV2(root, makeV2Project());
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      const stateBefore = (await api(server, 'GET', '/api/state')).json() as {
        value: {
          project: { settings: { params: { enabled: boolean }; defaultLightbox: boolean } };
        };
      };
      expect(stateBefore.value.project.settings.defaultLightbox).toBe(false);

      // Save via settings.defaultLightbox: true
      const saveTrue = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { settings: { defaultLightbox: true } },
        },
      });
      expect(saveTrue.json()).toMatchObject({ ok: true });

      const onDisk = ProjectV2Schema.parse(
        JSON.parse(await readFile(join(root, 'project.json'), 'utf8')) as unknown,
      );
      expect(onDisk.settings.defaultLightbox).toBe(true);
      expect(onDisk.settings.params.enabled).toBe(true);

      const stateAfterTrue = (await api(server, 'GET', '/api/state')).json() as {
        value: { project: { settings: { defaultLightbox: boolean } } };
      };
      expect(stateAfterTrue.value.project.settings.defaultLightbox).toBe(true);

      // Also supports top-level convenience patch { defaultLightbox: false }
      const saveFalse = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'project',
          id: 'project.json',
          patch: { defaultLightbox: false },
        },
      });
      expect(saveFalse.json()).toMatchObject({ ok: true });

      const stateAfterFalse = (await api(server, 'GET', '/api/state')).json() as {
        value: { project: { settings: { defaultLightbox: boolean } } };
      };
      expect(stateAfterFalse.value.project.settings.defaultLightbox).toBe(false);
    } finally {
      await stopServer(server, root);
    }
  });

  it('atomically persists SeriesWork members order, coverAssetId (member ID and null), and sceneNotes via POST /api/save { kind: "work" }', async () => {
    const { server, root } = await startServerOnTypical('d1-studio-series-save');
    try {
      await writeProjectV2(root, makeV2Project());
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      const reorderedMembers = [MEMBER_C, MEMBER_B, MEMBER_A];
      const updatedNotes = {
        [MEMBER_C]: '山脊终章提前为开篇引子',
        [MEMBER_B]: '云雾穿过松林中段',
      };

      const saveSeries = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'work',
          id: SERIES_WORK_ID,
          patch: {
            members: reorderedMembers,
            coverAssetId: MEMBER_B,
            sceneNotes: updatedNotes,
          },
        },
      });
      expect(saveSeries.json()).toMatchObject({ ok: true });

      const workRead = (await api(server, 'GET', `/api/content/work/${SERIES_WORK_ID}`)).json() as {
        ok: boolean;
        value: {
          frontmatter: {
            members: string[];
            coverAssetId: string | null;
            sceneNotes: Record<string, string>;
          };
        };
      };
      expect(workRead.ok).toBe(true);
      expect(workRead.value.frontmatter.members).toEqual(reorderedMembers);
      expect(workRead.value.frontmatter.coverAssetId).toBe(MEMBER_B);
      expect(workRead.value.frontmatter.sceneNotes).toEqual(updatedNotes);

      const stateWithExplicitCover = (await api(server, 'GET', '/api/state')).json() as {
        value: { works: readonly { id: string; coverAssetId: string | null }[] };
      };
      expect(
        stateWithExplicitCover.value.works.find((w) => w.id === SERIES_WORK_ID)?.coverAssetId,
      ).toBe(MEMBER_B);

      // Setting coverAssetId: null follows the first member (MEMBER_C)
      const saveFollowFirst = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'work',
          id: SERIES_WORK_ID,
          patch: { coverAssetId: null },
        },
      });
      expect(saveFollowFirst.json()).toMatchObject({ ok: true });

      const stateFollowFirst = (await api(server, 'GET', '/api/state')).json() as {
        value: { works: readonly { id: string; coverAssetId: string | null }[] };
      };
      expect(stateFollowFirst.value.works.find((w) => w.id === SERIES_WORK_ID)?.coverAssetId).toBe(
        MEMBER_C,
      );
    } finally {
      await stopServer(server, root);
    }
  });

  it('extracts ambientColors via browser chunk upload commit and maps StatePayload cleanly to Studio UI DTOs', async () => {
    const root = await freshDir('d1-studio-upload-and-mapping');
    const tmpDir = await freshDir('d1-upload-src');
    for (const entry of await readdir(TYPICAL_FIXTURE)) {
      await cp(join(TYPICAL_FIXTURE, entry), join(root, entry), { recursive: true });
    }
    await writeProjectV2(root, makeV2Project());
    initGitRepo(root);
    const server = await createStudioServer({
      root,
      appVersion: '0.0.0-test',
      runtimeMode: 'server',
      authMode: 'desktop-token',
      backgroundDerivation: false,
      builtinTemplatesDir: BUILTIN_TEMPLATES,
      getAvailableDiskBytes: () => Promise.resolve(16 * 1024 * 1024 * 1024),
      now: () => FIXED_NOW,
    });
    try {
      const uploadPhotoPath = join(tmpDir, 'browser-upload.png');
      await writeDualToneLandscapePng(uploadPhotoPath, 640, 480);
      const bytes = await readFile(uploadPhotoPath);
      const sha256 = await sha256File(uploadPhotoPath);

      const initRes = (
        await api(server, 'POST', '/api/upload/init', {
          body: {
            fileName: 'browser-upload.png',
            bytes: bytes.length,
            mime: 'image/png',
            chunkSize: bytes.length,
            totalChunks: 1,
            sha256,
          },
        })
      ).json() as { ok: boolean; value: { status: string; uploadId: string } };
      expect(initRes.ok).toBe(true);
      expect(initRes.value.status).toBe('ready');

      const chunkRes = await fetch(`${server.url}/api/upload/${initRes.value.uploadId}/chunk/0`, {
        method: 'PUT',
        headers: {
          'x-psb-token': server.token,
          'content-type': 'application/octet-stream',
          'sec-fetch-site': 'same-origin',
          origin: server.url,
        },
        body: bytes,
      });
      expect(chunkRes.status).toBe(200);

      const commitRes = (
        await api(server, 'POST', `/api/upload/${initRes.value.uploadId}/commit`, { body: {} })
      ).json() as {
        ok: boolean;
        value: { assetId: string; sha256: string; originalPath: string };
      };
      expect(commitRes.ok).toBe(true);
      expect(commitRes.value.sha256).toBe(sha256);

      const client = createHttpClient({
        token: server.token,
        fetchImpl: (input, init) => {
          const path =
            typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          return fetch(`${server.url}${path}`, init);
        },
      });
      const saveAssetRes = await client.saveAsset(commitRes.value.assetId, {
        rotation: 270,
        focalPoint: { x: 0.2, y: 0.8 },
      });
      expect(saveAssetRes.ok).toBe(true);
      const saveProjectRes = await client.save({
        kind: 'project',
        id: 'project.json',
        patch: { settings: { defaultLightbox: true } },
      });
      expect(saveProjectRes.ok).toBe(true);

      const uiStateRes = await client.state();
      expect(uiStateRes.ok).toBe(true);
      if (!uiStateRes.ok) {
        throw new Error('Expected state() to succeed');
      }
      expect(resolveDefaultLightbox(uiStateRes.value.project)).toBe(true);
      const mappedAsset = (uiStateRes.value.assets ?? []).find(
        (a) => a.id === commitRes.value.assetId,
      )!;
      expect(mappedAsset).toMatchObject({
        width: 480,
        height: 640,
        rawWidth: 640,
        rawHeight: 480,
        rotation: 270,
        focalPoint: { x: 0.2, y: 0.8 },
      });
      expect(resolveAssetRotation(mappedAsset)).toBe(270);
      expect(resolveEffectiveAssetDimensions(mappedAsset)).toEqual({ width: 480, height: 640 });
      expect(resolveAssetFocalPoint(mappedAsset.focalPoint)).toEqual({ x: 0.2, y: 0.8 });
      expect(mappedAsset.ambientColors?.top).toMatch(/^#[0-9a-f]{6}$/u);
      expect(mappedAsset.ambientColors?.bottom).toMatch(/^#[0-9a-f]{6}$/u);
    } finally {
      await stopServer(server, root);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rolls back content/assets.json and cleans up .txn/studio-asset-save-* when git commit fails', async () => {
    const { server, root } = await startServerOnTypical('d1-asset-patch-rollback');
    let refLockPath: string | null = null;
    try {
      await writeProjectV2(root, makeV2Project());
      initGitRepo(root);
      expect((await api(server, 'POST', '/api/open', { body: { root } })).json()).toMatchObject({
        ok: true,
      });

      const assetsFile = join(root, 'content', 'assets.json');
      const beforeText = await readFile(assetsFile, 'utf8');

      // 锁定当前分支 ref，稳定制造 gitCommitPathsIsolated 失败（headUpdated=false）。
      const headRefLine = (await readFile(join(root, '.git', 'HEAD'), 'utf8')).trim();
      expect(headRefLine.startsWith('ref: ')).toBe(true);
      const refRel = headRefLine.slice('ref: '.length);
      refLockPath = join(root, '.git', `${refRel}.lock`);
      await mkdir(join(root, '.git', 'refs', 'heads'), { recursive: true });
      await writeFile(refLockPath, 'locked-for-test', 'utf8');

      const failed = await api(server, 'POST', '/api/save', {
        body: {
          kind: 'asset',
          id: MEMBER_A,
          patch: { focalPoint: { x: 0.25, y: 0.75 } },
        },
      });
      const failedJson = failed.json() as { ok: boolean; errorKind?: string };
      expect(failedJson.ok).toBe(false);
      expect(failedJson.errorKind).toBe('env');

      // 写盘必须已回滚，且 .txn 下不得残留临时目录。
      expect(await readFile(assetsFile, 'utf8')).toBe(beforeText);
      const txnEntries = await readdir(join(root, '.txn')).catch(() => []);
      expect(txnEntries.filter((entry) => entry.startsWith('studio-asset-save-'))).toEqual([]);
    } finally {
      if (refLockPath !== null) {
        await rm(refLockPath, { force: true }).catch(() => undefined);
      }
      await stopServer(server, root);
    }
  });
});
