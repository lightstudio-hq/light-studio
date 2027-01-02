/**
 * AI 写入安全档位、暂存提案仓库与确定性内容修订指纹（ADR-0111 / Track 1D）。
 *
 * - `.studio/ai-policy.json`: AI 写入策略（`auto` | `tiered` | `staging`，默认 `tiered`）
 * - `.studio/ai-proposals/<id>.json`: 暂存提案记录（严格 ID 与路径边界守卫）
 * - `computeContentRevision(root)`: `project.json` + `content/**` 确定性 SHA-256 指纹
 *
 * 分层约束：L2 `project-io`，严禁导入 `@psb/media`、`@psb/git-service` 或上层包。
 */

import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

import { writeTextAtomic } from './atomic.js';
import { canonicalJson } from './canonical.js';
import { contentDirPath, projectFilePath } from './paths.js';
import { ID_PATTERN } from './project.js';
import { isPathWithinRoot } from './project-blocks.js';
import type {
  AiPolicyConfig,
  ContentRevisionInfo,
  Diagnostic,
  ProposalItem,
  ProposalOperationKind,
  ProposalRecord,
  ProposalRiskLevel,
  ProposalStatus,
  ProposalTargetKind,
  Result,
  SafetyTier,
} from './types.js';

export const STUDIO_DIR_NAME = '.studio';
export const AI_POLICY_FILE_NAME = 'ai-policy.json';
export const AI_PROPOSALS_DIR_NAME = 'ai-proposals';
export const DEFAULT_SAFETY_TIER: SafetyTier = 'tiered';

export const PROPOSAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;
const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/iu;
const VALID_SAFETY_TIERS = new Set<SafetyTier>(['auto', 'tiered', 'staging']);
const VALID_PROPOSAL_STATUSES = new Set<ProposalStatus>([
  'pending',
  'applied',
  'partially-applied',
  'discarded',
]);
const VALID_RISK_LEVELS = new Set<ProposalRiskLevel>(['low', 'medium', 'high']);
const VALID_TARGET_KINDS = new Set<ProposalTargetKind>([
  'project',
  'page',
  'work',
  'collection',
  'asset',
  'block',
  'deploy',
]);
const VALID_OPERATION_KINDS = new Set<ProposalOperationKind>([
  'update-page-blocks',
  'upsert-page',
  'delete-page',
  'upsert-work',
  'delete-work',
  'upsert-collection',
  'delete-collection',
  'update-site-theme',
  'style-swap',
  'update-copy-i18n',
  'update-media-protection',
  'curate-media',
  'publish-site',
  'record-deployment',
  'promote-block',
  'custom',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function toPosixPath(value: string): string {
  return sep === '/' ? value : value.split(sep).join('/');
}

function sha256HexUtf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256HexBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isAbsentError(error: unknown): boolean {
  if (!isRecord(error)) {
    return false;
  }
  const code = error['code'];
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function diagnosticFor(path: string, reason: string): Diagnostic {
  const safePath =
    path.includes('/') || path.includes('\\')
      ? (path.split(/[\\/]/u).at(-1) ?? 'proposal.json')
      : path;
  return {
    code: 'template.invalid_json',
    severity: 'error',
    params: { path: safePath, line: 0, reason },
    target: { kind: 'artifact', id: safePath },
    evidence: { path: safePath },
  };
}

function fail<T>(path: string, reason: string): Result<T> {
  return { ok: false, diagnostics: [diagnosticFor(path, reason)] };
}

export function studioDirPath(root: string): string {
  return join(root, STUDIO_DIR_NAME);
}

export function aiPolicyFilePath(root: string): string {
  return join(studioDirPath(root), AI_POLICY_FILE_NAME);
}

export function aiProposalsDirPath(root: string): string {
  return join(studioDirPath(root), AI_PROPOSALS_DIR_NAME);
}

export function isValidProposalId(id: string): boolean {
  if (!PROPOSAL_ID_PATTERN.test(id)) {
    return false;
  }
  if (id.includes('..') || id.includes('/') || id.includes('\\')) {
    return false;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(id)) {
    return false;
  }
  return true;
}

export function aiProposalFilePath(root: string, id: string): string | null {
  if (!isValidProposalId(id)) {
    return null;
  }
  const dir = resolve(aiProposalsDirPath(root));
  const candidate = resolve(dir, `${id}.json`);
  if (!isPathWithinRoot(dir, candidate)) {
    return null;
  }
  return candidate;
}

export function isSafetyTier(value: unknown): value is SafetyTier {
  return typeof value === 'string' && VALID_SAFETY_TIERS.has(value as SafetyTier);
}

function parseAiPolicy(raw: unknown): AiPolicyConfig | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw['version'] !== 1) {
    return null;
  }
  if (!isSafetyTier(raw['safetyTier'])) {
    return null;
  }
  if (typeof raw['updatedAt'] !== 'string' || raw['updatedAt'].trim() === '') {
    return null;
  }
  return {
    version: 1,
    safetyTier: raw['safetyTier'],
    updatedAt: raw['updatedAt'],
  };
}

const ULID_TARGET_KINDS = new Set<ProposalTargetKind>(['work', 'page', 'collection', 'asset']);

function parseProposalItem(raw: unknown): ProposalItem | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = raw['id'];
  const title = raw['title'];
  const operation = raw['operation'];
  const targetKind = raw['targetKind'];
  const targetId = raw['targetId'];
  const risk = raw['risk'];
  if (
    typeof id !== 'string' ||
    id.trim() === '' ||
    typeof title !== 'string' ||
    typeof operation !== 'string' ||
    !VALID_OPERATION_KINDS.has(operation as ProposalOperationKind) ||
    typeof targetKind !== 'string' ||
    !VALID_TARGET_KINDS.has(targetKind as ProposalTargetKind) ||
    typeof targetId !== 'string' ||
    (ULID_TARGET_KINDS.has(targetKind as ProposalTargetKind) && !ID_PATTERN.test(targetId)) ||
    typeof risk !== 'string' ||
    !VALID_RISK_LEVELS.has(risk as ProposalRiskLevel)
  ) {
    return null;
  }

  const meta = typeof raw['meta'] === 'string' ? raw['meta'] : undefined;
  const targetPath = typeof raw['targetPath'] === 'string' ? raw['targetPath'] : undefined;
  const selectedByDefault =
    typeof raw['selectedByDefault'] === 'boolean' ? raw['selectedByDefault'] : undefined;
  const rawStatus = raw['status'];
  const status =
    rawStatus === 'pending' ||
    rawStatus === 'applied' ||
    rawStatus === 'skipped' ||
    rawStatus === 'discarded'
      ? rawStatus
      : undefined;
  const patch = isRecord(raw['patch']) ? raw['patch'] : undefined;

  return {
    id,
    title,
    ...(meta === undefined ? {} : { meta }),
    operation: operation as ProposalOperationKind,
    targetKind: targetKind as ProposalTargetKind,
    targetId,
    ...(targetPath === undefined ? {} : { targetPath }),
    risk: risk as ProposalRiskLevel,
    ...(raw['before'] === undefined ? {} : { before: raw['before'] }),
    ...(raw['after'] === undefined ? {} : { after: raw['after'] }),
    ...(patch === undefined ? {} : { patch }),
    ...(selectedByDefault === undefined ? {} : { selectedByDefault }),
    ...(status === undefined ? {} : { status }),
  };
}

function parseProposalRecord(raw: unknown): ProposalRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw['version'] !== 1) {
    return null;
  }
  const id = raw['id'];
  const title = raw['title'];
  const status = raw['status'];
  const safetyTier = raw['safetyTier'];
  const baseRevision = raw['baseRevision'];
  const createdAt = raw['createdAt'];
  const updatedAt = raw['updatedAt'];
  const rawItems = raw['items'];
  if (
    typeof id !== 'string' ||
    !isValidProposalId(id) ||
    typeof title !== 'string' ||
    typeof status !== 'string' ||
    !VALID_PROPOSAL_STATUSES.has(status as ProposalStatus) ||
    !isSafetyTier(safetyTier) ||
    typeof baseRevision !== 'string' ||
    typeof createdAt !== 'string' ||
    typeof updatedAt !== 'string' ||
    !Array.isArray(rawItems)
  ) {
    return null;
  }

  const items: ProposalItem[] = [];
  for (const entry of rawItems) {
    const parsedItem = parseProposalItem(entry);
    if (parsedItem === null) {
      return null;
    }
    items.push(parsedItem);
  }

  const summary = typeof raw['summary'] === 'string' ? raw['summary'] : undefined;
  const commitId = typeof raw['commitId'] === 'string' ? raw['commitId'] : undefined;
  const appliedItemIds = Array.isArray(raw['appliedItemIds'])
    ? raw['appliedItemIds'].filter((item): item is string => typeof item === 'string')
    : undefined;

  let createdBy: ProposalRecord['createdBy'];
  if (isRecord(raw['createdBy'])) {
    const clientName =
      typeof raw['createdBy']['clientName'] === 'string'
        ? raw['createdBy']['clientName']
        : undefined;
    const sessionId =
      typeof raw['createdBy']['sessionId'] === 'string' ? raw['createdBy']['sessionId'] : undefined;
    createdBy = {
      ...(clientName === undefined ? {} : { clientName }),
      ...(sessionId === undefined ? {} : { sessionId }),
    };
  }

  let overlay: ProposalRecord['overlay'];
  if (isRecord(raw['overlay'])) {
    const passed = raw['overlay']['passed'];
    const errorCount = raw['overlay']['errorCount'];
    const warningCount = raw['overlay']['warningCount'];
    if (
      typeof passed === 'boolean' &&
      typeof errorCount === 'number' &&
      typeof warningCount === 'number'
    ) {
      const previewPageIds = Array.isArray(raw['overlay']['previewPageIds'])
        ? raw['overlay']['previewPageIds'].filter((v): v is string => typeof v === 'string')
        : undefined;
      overlay = {
        passed,
        errorCount,
        warningCount,
        ...(previewPageIds === undefined ? {} : { previewPageIds }),
      };
    }
  }

  return {
    version: 1,
    id,
    title,
    ...(summary === undefined ? {} : { summary }),
    status: status as ProposalStatus,
    safetyTier,
    baseRevision,
    createdAt,
    updatedAt,
    ...(createdBy === undefined ? {} : { createdBy }),
    items,
    ...(overlay === undefined ? {} : { overlay }),
    ...(appliedItemIds === undefined ? {} : { appliedItemIds }),
    ...(commitId === undefined ? {} : { commitId }),
  };
}

type ProposalDirSafeState =
  | { readonly kind: 'ok'; readonly rootReal: string; readonly dirReal: string }
  | { readonly kind: 'absent'; readonly rootReal: string }
  | { readonly kind: 'unsafe' };

/**
 * 逐段核验 `<root>` → `.studio` → `.studio/ai-proposals` 的真实路径，
 * 拒绝任何符号链接、非目录段或越界路径；仅在某段确实 `ENOENT` 时才视为尚未创建。
 */
async function verifyProposalDirChain(root: string): Promise<ProposalDirSafeState> {
  let rootReal: string;
  try {
    rootReal = await realpath(root);
  } catch {
    return { kind: 'unsafe' };
  }

  let parentReal = rootReal;
  const segments = [STUDIO_DIR_NAME, AI_PROPOSALS_DIR_NAME] as const;
  for (const segment of segments) {
    const segmentPath = join(parentReal, segment);
    let info;
    try {
      info = await lstat(segmentPath);
    } catch (error) {
      if (isAbsentError(error)) {
        return { kind: 'absent', rootReal };
      }
      return { kind: 'unsafe' };
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return { kind: 'unsafe' };
    }
    let segmentReal: string;
    try {
      segmentReal = await realpath(segmentPath);
    } catch {
      return { kind: 'unsafe' };
    }
    if (segmentReal === parentReal || !isPathWithinRoot(parentReal, segmentReal)) {
      return { kind: 'unsafe' };
    }
    parentReal = segmentReal;
  }

  return { kind: 'ok', rootReal, dirReal: parentReal };
}

async function ensureProposalFileSafe(root: string, id: string): Promise<string | null> {
  const candidate = aiProposalFilePath(root, id);
  if (candidate === null) {
    return null;
  }
  const dirState = await verifyProposalDirChain(root);
  if (dirState.kind === 'unsafe') {
    return null;
  }
  if (dirState.kind === 'absent') {
    return join(dirState.rootReal, STUDIO_DIR_NAME, AI_PROPOSALS_DIR_NAME, `${id}.json`);
  }

  const resolvedCandidate = join(dirState.dirReal, `${id}.json`);
  let fileInfo;
  try {
    fileInfo = await lstat(resolvedCandidate);
  } catch (error) {
    if (isAbsentError(error)) {
      return resolvedCandidate;
    }
    return null;
  }
  if (fileInfo.isSymbolicLink() || !fileInfo.isFile()) {
    return null;
  }
  let fileReal: string;
  try {
    fileReal = await realpath(resolvedCandidate);
  } catch {
    return null;
  }
  if (!isPathWithinRoot(dirState.dirReal, fileReal)) {
    return null;
  }
  return fileReal;
}

/** 读取 `.studio/ai-policy.json`；缺失时回退默认档位 `tiered`。 */
export async function readAiPolicy(
  root: string,
  now: () => Date = () => new Date(),
): Promise<Result<AiPolicyConfig>> {
  const filePath = aiPolicyFilePath(root);
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isAbsentError(error)) {
      return {
        ok: true,
        value: {
          version: 1,
          safetyTier: DEFAULT_SAFETY_TIER,
          updatedAt: now().toISOString(),
        },
      };
    }
    return fail(filePath, error instanceof Error ? error.message : String(error));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch (error) {
    return fail(filePath, error instanceof Error ? error.message : 'invalid-json');
  }

  const config = parseAiPolicy(parsed);
  if (config === null) {
    return fail(filePath, 'invalid-ai-policy');
  }
  return { ok: true, value: config };
}

/** 原子写入 `.studio/ai-policy.json`。 */
export async function writeAiPolicy(
  root: string,
  safetyTier: SafetyTier,
  now: () => Date = () => new Date(),
): Promise<Result<AiPolicyConfig>> {
  if (!isSafetyTier(safetyTier)) {
    return fail(aiPolicyFilePath(root), 'invalid-safety-tier');
  }
  const config: AiPolicyConfig = {
    version: 1,
    safetyTier,
    updatedAt: now().toISOString(),
  };
  const filePath = aiPolicyFilePath(root);
  try {
    await writeTextAtomic(filePath, canonicalJson(config));
    return { ok: true, value: config };
  } catch (error) {
    return fail(filePath, error instanceof Error ? error.message : String(error));
  }
}

/** 列出 `.studio/ai-proposals/*.json`（按更新时间降序）。 */
export async function listProposals(root: string): Promise<Result<readonly ProposalRecord[]>> {
  const dir = aiProposalsDirPath(root);
  const dirState = await verifyProposalDirChain(root);
  if (dirState.kind === 'unsafe') {
    return fail(dir, 'invalid-proposal-dir');
  }
  if (dirState.kind === 'absent') {
    return { ok: true, value: [] };
  }
  let names: string[];
  try {
    names = await readdir(dirState.dirReal);
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: true, value: [] };
    }
    return fail(dir, error instanceof Error ? error.message : String(error));
  }

  const records: ProposalRecord[] = [];
  for (const name of names.sort()) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const id = name.slice(0, -'.json'.length);
    if (!isValidProposalId(id)) {
      continue;
    }
    const read = await readProposal(root, id);
    if (read.ok && read.value !== null) {
      records.push(read.value);
    }
  }

  records.sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) {
      return a.updatedAt > b.updatedAt ? -1 : 1;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt > b.createdAt ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return { ok: true, value: records };
}

/** 读取单条暂存提案（严格校验 ID，防路径逃逸）；不存在时返回 `null`。 */
export async function readProposal(
  root: string,
  id: string,
): Promise<Result<ProposalRecord | null>> {
  const filePath = await ensureProposalFileSafe(root, id);
  if (filePath === null) {
    return fail(`${AI_PROPOSALS_DIR_NAME}/${id}.json`, 'invalid-proposal-id');
  }
  let text: string;
  try {
    text = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isAbsentError(error)) {
      return { ok: true, value: null };
    }
    return fail(filePath, error instanceof Error ? error.message : String(error));
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(text));
  } catch (error) {
    return fail(filePath, error instanceof Error ? error.message : 'invalid-json');
  }

  const record = parseProposalRecord(parsed);
  if (record === null || record.id !== id) {
    return fail(filePath, 'invalid-proposal-record');
  }
  return { ok: true, value: record };
}

/** 原子写入 `.studio/ai-proposals/<id>.json`。 */
export async function writeProposal(
  root: string,
  proposal: ProposalRecord,
): Promise<Result<ProposalRecord>> {
  const filePath = await ensureProposalFileSafe(root, proposal.id);
  if (filePath === null) {
    return fail(`${AI_PROPOSALS_DIR_NAME}/${proposal.id}.json`, 'invalid-proposal-id');
  }
  const normalized = parseProposalRecord(proposal);
  if (normalized === null) {
    return fail(filePath, 'invalid-proposal-record');
  }
  try {
    await writeTextAtomic(filePath, canonicalJson(normalized));
    return { ok: true, value: normalized };
  } catch (error) {
    return fail(filePath, error instanceof Error ? error.message : String(error));
  }
}

/** 删除 `.studio/ai-proposals/<id>.json`（存在返回 `true`，不存在返回 `false`）。 */
export async function deleteProposal(root: string, id: string): Promise<Result<boolean>> {
  const filePath = await ensureProposalFileSafe(root, id);
  if (filePath === null) {
    return fail(`${AI_PROPOSALS_DIR_NAME}/${id}.json`, 'invalid-proposal-id');
  }
  try {
    const info = await lstat(filePath).catch((error: unknown) => {
      if (isAbsentError(error)) {
        return null;
      }
      throw error;
    });
    if (info === null) {
      return { ok: true, value: false };
    }
    await rm(filePath, { force: true });
    return { ok: true, value: true };
  } catch (error) {
    return fail(filePath, error instanceof Error ? error.message : String(error));
  }
}

async function collectFilesSorted(dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isAbsentError(error)) {
      return;
    }
    throw error;
  }
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of sorted) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFilesSorted(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
}

async function hashContentFile(absPath: string, relPosix: string): Promise<string> {
  if (relPosix.endsWith('.json')) {
    const raw = await readFile(absPath, 'utf8');
    try {
      const parsed = JSON.parse(stripBom(raw)) as unknown;
      return sha256HexUtf8(canonicalJson(parsed));
    } catch {
      return sha256HexUtf8(stripBom(raw).replace(/\r\n?/gu, '\n'));
    }
  }
  if (relPosix.endsWith('.md') || relPosix.endsWith('.txt') || relPosix.endsWith('.yaml')) {
    const raw = await readFile(absPath, 'utf8');
    return sha256HexUtf8(stripBom(raw).replace(/\r\n?/gu, '\n'));
  }
  const bytes = await readFile(absPath);
  return sha256HexBytes(bytes);
}

/**
 * 计算 `project.json` 与 `content/**` 的确定性 SHA-256 修订指纹（供 `If-Match` 乐观并发守卫使用）。
 */
export async function computeContentRevision(
  root: string,
  now: () => Date = () => new Date(),
): Promise<Result<ContentRevisionInfo>> {
  const projPath = projectFilePath(root);
  const entityRevisions: Record<string, string> = {};

  try {
    entityRevisions['project.json'] = await hashContentFile(projPath, 'project.json');
  } catch (error) {
    return fail(projPath, error instanceof Error ? error.message : String(error));
  }

  const contentFiles: string[] = [];
  try {
    await collectFilesSorted(contentDirPath(root), contentFiles);
    const resolvedContentFiles = contentFiles
      .map((absPath) => ({
        absPath,
        relPosix: toPosixPath(relative(root, absPath)),
      }))
      .sort((a, b) => (a.relPosix < b.relPosix ? -1 : a.relPosix > b.relPosix ? 1 : 0));

    for (const file of resolvedContentFiles) {
      entityRevisions[file.relPosix] = await hashContentFile(file.absPath, file.relPosix);
    }
  } catch (error) {
    return fail(contentDirPath(root), error instanceof Error ? error.message : String(error));
  }

  const orderedEntries = Object.keys(entityRevisions)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => [key, entityRevisions[key]!] as const);

  const revision = sha256HexUtf8(canonicalJson(orderedEntries));
  return {
    ok: true,
    value: {
      revision,
      computedAt: now().toISOString(),
      entityRevisions,
    },
  };
}
