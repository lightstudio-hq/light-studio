import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { renameWithRetry, writeTextAtomic } from '@psb/project-io';

import { isSafeRemoteRelativePath, sha256HexBytes } from './manifest.js';
import {
  isSyncPlatform,
  type DeployBundleFile,
  type DeploySnapshotEntry,
  type DeploySnapshotsSummary,
  type SyncPlatform,
} from './types.js';

export const MAX_DEPLOY_SNAPSHOTS = 3;
const SNAPSHOTS_DIR = '.studio/deploy-snapshots';
const BLOBS_DIR = 'blobs';
const RELEASES_DIR = 'releases';

interface StoredSnapshotFileMeta {
  readonly path: string;
  readonly sha256: string;
  readonly contentType: string;
  readonly cacheControl: string;
  readonly bytes: number;
}

interface StoredSnapshotRecord {
  readonly schemaVersion: 1;
  readonly snapshotId: string;
  readonly platform: SyncPlatform;
  readonly targetKey: string;
  readonly editionTag?: string;
  readonly createdAt: string;
  readonly files: readonly StoredSnapshotFileMeta[];
}

function snapshotsRoot(root: string): string {
  return join(root, SNAPSHOTS_DIR);
}

function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9_-]{4,80}$/u.test(id);
}

async function readStoredRecord(filePath: string): Promise<StoredSnapshotRecord | null> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (
      rec['schemaVersion'] !== 1 ||
      typeof rec['snapshotId'] !== 'string' ||
      !isSafeId(rec['snapshotId']) ||
      !isSyncPlatform(rec['platform']) ||
      typeof rec['targetKey'] !== 'string' ||
      typeof rec['createdAt'] !== 'string' ||
      !Array.isArray(rec['files'])
    ) {
      return null;
    }
    const files: StoredSnapshotFileMeta[] = [];
    for (const entry of rec['files']) {
      if (typeof entry !== 'object' || entry === null) return null;
      const f = entry as Record<string, unknown>;
      if (
        typeof f['path'] !== 'string' ||
        !isSafeRemoteRelativePath(f['path']) ||
        typeof f['sha256'] !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(f['sha256']) ||
        typeof f['contentType'] !== 'string' ||
        typeof f['cacheControl'] !== 'string' ||
        typeof f['bytes'] !== 'number'
      ) {
        return null;
      }
      files.push({
        path: f['path'],
        sha256: f['sha256'],
        contentType: f['contentType'],
        cacheControl: f['cacheControl'],
        bytes: f['bytes'],
      });
    }
    return {
      schemaVersion: 1,
      snapshotId: rec['snapshotId'],
      platform: rec['platform'],
      targetKey: rec['targetKey'],
      ...(typeof rec['editionTag'] === 'string' ? { editionTag: rec['editionTag'] } : {}),
      createdAt: rec['createdAt'],
      files,
    };
  } catch {
    return null;
  }
}

async function gcUnreferencedBlobs(root: string): Promise<void> {
  const base = snapshotsRoot(root);
  const releasesDir = join(base, RELEASES_DIR);
  const blobsDir = join(base, BLOBS_DIR);
  const keepShas = new Set<string>();

  try {
    const releaseFiles = await readdir(releasesDir);
    for (const name of releaseFiles) {
      if (!name.endsWith('.json')) continue;
      const rec = await readStoredRecord(join(releasesDir, name));
      if (rec === null) {
        // fail-closed: 若存在损坏/不可读的发布记录，放弃清理任何 blob，避免误删有效快照数据
        return;
      }
      for (const f of rec.files) {
        keepShas.add(f.sha256);
      }
    }
  } catch {
    return;
  }

  try {
    const blobFiles = await readdir(blobsDir);
    for (const sha of blobFiles) {
      if (!keepShas.has(sha)) {
        await rm(join(blobsDir, sha), { force: true });
      }
    }
  } catch {
    // ignore missing blobsDir
  }
}

export async function saveDeploySnapshot(
  root: string,
  input: {
    readonly snapshotId: string;
    readonly platform: SyncPlatform;
    readonly targetKey: string;
    readonly editionTag?: string;
    readonly files: readonly DeployBundleFile[];
    readonly now: () => Date;
  },
): Promise<DeploySnapshotEntry> {
  if (!isSafeId(input.snapshotId)) {
    throw new Error(`非法的快照编号：${input.snapshotId}`);
  }
  const base = snapshotsRoot(root);
  const blobsDir = join(base, BLOBS_DIR);
  const releasesDir = join(base, RELEASES_DIR);
  await mkdir(blobsDir, { recursive: true });
  await mkdir(releasesDir, { recursive: true });

  const fileMetas: StoredSnapshotFileMeta[] = [];
  let totalBytes = 0;

  for (const file of input.files) {
    if (!isSafeRemoteRelativePath(file.path)) {
      throw new Error(`非法的快照文件路径：${file.path}`);
    }
    const blobPath = join(blobsDir, file.sha256);
    let blobValid: boolean;
    try {
      const existing = new Uint8Array(await readFile(blobPath));
      blobValid = sha256HexBytes(existing) === file.sha256;
    } catch {
      blobValid = false;
    }
    if (!blobValid) {
      const tmpPath = `${blobPath}.${String(process.pid)}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmpPath, file.bytes);
      try {
        await renameWithRetry(tmpPath, blobPath);
      } catch (error) {
        await rm(tmpPath, { force: true }).catch(() => undefined);
        throw error;
      }
    }
    totalBytes += file.bytes.byteLength;
    fileMetas.push({
      path: file.path,
      sha256: file.sha256,
      contentType: file.contentType,
      cacheControl: file.cacheControl,
      bytes: file.bytes.byteLength,
    });
  }

  const createdAt = input.now().toISOString();
  const record: StoredSnapshotRecord = {
    schemaVersion: 1,
    snapshotId: input.snapshotId,
    platform: input.platform,
    targetKey: input.targetKey,
    ...(input.editionTag === undefined ? {} : { editionTag: input.editionTag }),
    createdAt,
    files: fileMetas,
  };

  await writeTextAtomic(
    join(releasesDir, `${input.snapshotId}.json`),
    `${JSON.stringify(record, null, 2)}\n`,
  );

  // Prune to MAX_DEPLOY_SNAPSHOTS per (platform, targetKey) group (newest first, snapshotId tie-break).
  const allNames = (await readdir(releasesDir)).filter((n) => n.endsWith('.json'));
  const groups = new Map<string, StoredSnapshotRecord[]>();
  for (const name of allNames) {
    const rec = await readStoredRecord(join(releasesDir, name));
    if (rec === null) continue;
    const key = `${rec.platform}\0${rec.targetKey}`;
    const list = groups.get(key);
    if (list === undefined) {
      groups.set(key, [rec]);
    } else {
      list.push(rec);
    }
  }
  for (const group of groups.values()) {
    group.sort((a, b) => {
      if (a.createdAt !== b.createdAt) {
        return a.createdAt > b.createdAt ? -1 : 1;
      }
      return a.snapshotId > b.snapshotId ? -1 : a.snapshotId < b.snapshotId ? 1 : 0;
    });
    for (const extra of group.slice(MAX_DEPLOY_SNAPSHOTS)) {
      await rm(join(releasesDir, `${extra.snapshotId}.json`), { force: true });
    }
  }
  await gcUnreferencedBlobs(root);

  return {
    snapshotId: input.snapshotId,
    platform: input.platform,
    targetKey: input.targetKey,
    ...(input.editionTag === undefined ? {} : { editionTag: input.editionTag }),
    createdAt,
    fileCount: fileMetas.length,
    totalBytes,
  };
}

export async function listDeploySnapshots(root: string): Promise<DeploySnapshotsSummary> {
  const base = snapshotsRoot(root);
  const releasesDir = join(base, RELEASES_DIR);
  const blobsDir = join(base, BLOBS_DIR);
  const snapshots: DeploySnapshotEntry[] = [];

  try {
    const names = await readdir(releasesDir);
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const rec = await readStoredRecord(join(releasesDir, name));
      if (rec === null) continue;
      let logicalBytes = 0;
      for (const f of rec.files) logicalBytes += f.bytes;
      snapshots.push({
        snapshotId: rec.snapshotId,
        platform: rec.platform,
        targetKey: rec.targetKey,
        ...(rec.editionTag === undefined ? {} : { editionTag: rec.editionTag }),
        createdAt: rec.createdAt,
        fileCount: rec.files.length,
        totalBytes: logicalBytes,
      });
    }
  } catch {
    return { snapshots: [], totalBytes: 0 };
  }

  snapshots.sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0));

  let diskBytes = 0;
  try {
    const blobNames = await readdir(blobsDir);
    for (const name of blobNames) {
      const info = await stat(join(blobsDir, name));
      diskBytes += info.size;
    }
  } catch {
    diskBytes = 0;
  }

  return { snapshots, totalBytes: diskBytes };
}

export async function readDeploySnapshot(
  root: string,
  snapshotId: string,
): Promise<{
  readonly meta: DeploySnapshotEntry;
  readonly files: readonly DeployBundleFile[];
} | null> {
  if (!isSafeId(snapshotId)) return null;
  const base = snapshotsRoot(root);
  const rec = await readStoredRecord(join(base, RELEASES_DIR, `${snapshotId}.json`));
  if (rec === null) return null;

  const files: DeployBundleFile[] = [];
  let totalBytes = 0;
  for (const f of rec.files) {
    try {
      const bytes = new Uint8Array(await readFile(join(base, BLOBS_DIR, f.sha256)));
      if (sha256HexBytes(bytes) !== f.sha256) {
        return null;
      }
      totalBytes += bytes.byteLength;
      files.push({
        path: f.path,
        bytes,
        sha256: f.sha256,
        contentType: f.contentType,
        cacheControl: f.cacheControl,
      });
    } catch {
      return null;
    }
  }

  return {
    meta: {
      snapshotId: rec.snapshotId,
      platform: rec.platform,
      targetKey: rec.targetKey,
      ...(rec.editionTag === undefined ? {} : { editionTag: rec.editionTag }),
      createdAt: rec.createdAt,
      fileCount: files.length,
      totalBytes,
    },
    files,
  };
}

export async function clearDeploySnapshots(
  root: string,
): Promise<{ readonly clearedCount: number; readonly freedBytes: number }> {
  const before = await listDeploySnapshots(root);
  await rm(snapshotsRoot(root), { recursive: true, force: true });
  return {
    clearedCount: before.snapshots.length,
    freedBytes: before.totalBytes,
  };
}
