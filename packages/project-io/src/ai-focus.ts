/**
 * `.studio/ai-focus.json` 焦点上下文管理（ADR-0109）。
 *
 * 供 Studio 页面/素材「设为焦点」与 MCP `psb_session_control` / `psb://studio/selection`
 * 读写当前关注目标。严格遵守 L2 边界（仅依赖 Node 内置模块与同包路径/原子写）。
 */

import { readFile, rm } from 'node:fs/promises';

import { writeTextAtomic } from './atomic.js';
import { aiFocusFilePath } from './paths.js';
import type { AiFocusSelection, AiFocusTargetKind } from './types.js';

const BOM = '\uFEFF';

/** 默认焦点过期时长：2 小时（毫秒）。 */
export const DEFAULT_AI_FOCUS_MAX_AGE_MS = 2 * 60 * 60 * 1000;

const VALID_TARGET_KINDS = new Set<AiFocusTargetKind>([
  'page',
  'block',
  'work',
  'asset',
  'collection',
]);

function isValidTargetKind(value: unknown): value is AiFocusTargetKind {
  return typeof value === 'string' && VALID_TARGET_KINDS.has(value as AiFocusTargetKind);
}

function normalizeFocusSelection(value: unknown): AiFocusSelection | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const raw = value as Record<string, unknown>;
  if (raw['version'] !== 1) {
    return null;
  }
  if (!isValidTargetKind(raw['targetKind'])) {
    return null;
  }
  const updatedAt = raw['updatedAt'];
  if (typeof updatedAt !== 'string' || Number.isNaN(Date.parse(updatedAt))) {
    return null;
  }

  const optionalString = (key: string): string | undefined | null => {
    const val = raw[key];
    if (val === undefined) return undefined;
    if (typeof val !== 'string') return null;
    return val;
  };

  const pageId = optionalString('pageId');
  const blockInstanceId = optionalString('blockInstanceId');
  const workId = optionalString('workId');
  const assetId = optionalString('assetId');
  const collectionId = optionalString('collectionId');
  const label = optionalString('label');
  if (
    pageId === null ||
    blockInstanceId === null ||
    workId === null ||
    assetId === null ||
    collectionId === null ||
    label === null
  ) {
    return null;
  }

  const staleAfterMs = raw['staleAfterMs'];
  if (
    staleAfterMs !== undefined &&
    (typeof staleAfterMs !== 'number' || !Number.isFinite(staleAfterMs) || staleAfterMs <= 0)
  ) {
    return null;
  }

  return {
    version: 1,
    targetKind: raw['targetKind'],
    ...(pageId === undefined ? {} : { pageId }),
    ...(blockInstanceId === undefined ? {} : { blockInstanceId }),
    ...(workId === undefined ? {} : { workId }),
    ...(assetId === undefined ? {} : { assetId }),
    ...(collectionId === undefined ? {} : { collectionId }),
    ...(label === undefined ? {} : { label }),
    updatedAt,
    ...(staleAfterMs === undefined ? {} : { staleAfterMs }),
  };
}

/**
 * 读取 `<root>/.studio/ai-focus.json`。
 * 文件不存在、不可读或格式损坏时返回 `null`。
 */
export async function readAiFocus(root: string): Promise<AiFocusSelection | null> {
  const file = aiFocusFilePath(root);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text.startsWith(BOM) ? text.slice(BOM.length) : text);
    return normalizeFocusSelection(parsed);
  } catch {
    return null;
  }
}

/**
 * 原子写入 `<root>/.studio/ai-focus.json`。
 */
export async function writeAiFocus(
  root: string,
  selection: AiFocusSelection,
): Promise<AiFocusSelection> {
  const normalized = normalizeFocusSelection(selection);
  if (normalized === null) {
    throw new Error('无效的 AiFocusSelection 对象');
  }
  await writeTextAtomic(aiFocusFilePath(root), `${JSON.stringify(normalized, null, 2)}\n`);
  return normalized;
}

/**
 * 判断焦点是否超过保留时效（默认 2 小时）。
 * 优先使用 `selection.staleAfterMs`（若存在），否则使用 `maxAgeMs`。
 */
export function isAiFocusStale(
  selection: AiFocusSelection | null,
  nowMs: number = Date.now(),
  maxAgeMs: number = DEFAULT_AI_FOCUS_MAX_AGE_MS,
): boolean {
  if (selection === null) {
    return false;
  }
  const updatedMs = Date.parse(selection.updatedAt);
  if (Number.isNaN(updatedMs)) {
    return true;
  }
  const effectiveMaxAgeMs = selection.staleAfterMs ?? maxAgeMs;
  if (effectiveMaxAgeMs <= 0) {
    return true;
  }
  return nowMs - updatedMs > effectiveMaxAgeMs;
}

/**
 * 清除 `<root>/.studio/ai-focus.json`。
 */
export async function clearAiFocus(root: string): Promise<void> {
  await rm(aiFocusFilePath(root), { force: true });
}
