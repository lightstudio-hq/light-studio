/**
 * 健康检查载荷构建（ADR-0116 / D-317）。
 *
 * `GET /api/health` 在自托管模式下豁免认证（供 Docker `HEALTHCHECK` 与监控探针调用），
 * 因此返回值严格限定为非敏感运行态摘要：绝不泄露宿主绝对路径、令牌、会话密钥、
 * 项目名称或 `.lock` 持有者细节（pid/host/sessionId/clientName/task）。
 */
import { readLockInfo } from '@psb/project-io';

import type { StudioRuntimeMode } from './types.js';

export interface StudioHealthDeps {
  readonly version: string;
  readonly startedAt: string;
  readonly runtimeMode?: StudioRuntimeMode;
  readonly service: {
    readonly appVersion: string;
    readonly root: string | null;
  };
}

export interface StudioHealthPayload {
  readonly version: string;
  readonly appVersion: string;
  readonly startedAt: string;
  readonly runtimeMode: StudioRuntimeMode;
  readonly projectInitialized: boolean;
  readonly locked: boolean;
  readonly memoryRssBytes: number;
}

/** 只读探测当前项目是否持锁；不可读/损坏的 `.lock` 按 G2-14 视作已加锁，绝不修改锁文件。 */
async function isProjectLocked(root: string | null): Promise<boolean> {
  if (root === null) {
    return false;
  }
  const read = await readLockInfo(root);
  return !read.ok || read.value !== null;
}

export async function buildHealthPayload(deps: StudioHealthDeps): Promise<StudioHealthPayload> {
  const root = deps.service.root;
  return {
    version: deps.version,
    appVersion: deps.service.appVersion,
    startedAt: deps.startedAt,
    runtimeMode: deps.runtimeMode ?? 'desktop',
    projectInitialized: root !== null,
    locked: await isProjectLocked(root),
    memoryRssBytes: process.memoryUsage.rss(),
  };
}
