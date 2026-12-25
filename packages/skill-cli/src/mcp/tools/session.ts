/**
 * `psb mcp` 协作会话域工具集（Track 1A / ADR-0109）。
 */

import { resolve } from 'node:path';

import {
  describeLockState,
  isAiFocusStale,
  isProjectRoot,
  readAiFocus,
  releaseLockIfMatches,
  writeAiFocus,
  type AiFocusSelection,
  type AiFocusTargetKind,
} from '@psb/project-io';

import { beginAiSession, finishAiSession } from '../../session-lifecycle.js';
import {
  assertRemoteSessionOwnership,
  errorResult,
  isServerMode,
  okResult,
  redactLockForScope,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

type SessionControlAction = 'status' | 'begin' | 'end' | 'force_unlock' | 'get_focus' | 'set_focus';

const VALID_ACTIONS = new Set<SessionControlAction>([
  'status',
  'begin',
  'end',
  'force_unlock',
  'get_focus',
  'set_focus',
]);

const VALID_FOCUS_KINDS = new Set<AiFocusTargetKind>([
  'page',
  'block',
  'work',
  'asset',
  'collection',
]);

function optionalNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function boundSessionIdForRoot(ctx: McpRuntimeContext, root: string): string | undefined {
  const sid = optionalNonEmptyString(ctx.sessionId);
  if (sid === undefined) {
    return undefined;
  }
  if (ctx.sessionRoot !== undefined && resolve(ctx.sessionRoot) !== resolve(root)) {
    return undefined;
  }
  return sid;
}

async function handleSessionControl(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const action = args['action'];
  if (typeof action !== 'string' || !VALID_ACTIONS.has(action as SessionControlAction)) {
    return errorResult(
      'action 必须是 status / begin / end / force_unlock / get_focus / set_focus 之一',
      { received: action ?? null },
    );
  }

  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult('目标目录不是有效的摄影站点项目（缺少 project.json）', { root });
  }

  const nowMs = ctx.deps.now().getTime();

  switch (action as SessionControlAction) {
    case 'status': {
      const sessionId =
        optionalNonEmptyString(args['sessionId']) ?? boundSessionIdForRoot(ctx, root);
      const descResult = await describeLockState(root, sessionId);
      const description = descResult.ok
        ? descResult.value
        : {
            kind: 'unparsable' as const,
            pidAlive: false,
            safeToUnlock: false,
            safeToForceUnlock: false,
            lock: null,
            readable: false,
          };
      const focus = await readAiFocus(root);
      const redactedLock =
        description.lock !== null ? redactLockForScope(description.lock, ctx) : null;
      const redactedDescription =
        description.lock !== null ? { ...description, lock: redactedLock } : description;
      return okResult({
        root,
        description: redactedDescription,
        lock: redactedLock,
        readable: description.readable,
        pidAlive: description.pidAlive,
        safeToForceUnlock: description.safeToForceUnlock,
        focus,
        focusStale: isAiFocusStale(focus, nowMs),
      });
    }

    case 'begin': {
      const clientName = optionalNonEmptyString(args['clientName']);
      const task = optionalNonEmptyString(args['task']);
      const sessionId = optionalNonEmptyString(args['sessionId']);
      const begun = await beginAiSession(root, {
        appVersion: ctx.deps.appVersion,
        deps: ctx.deps,
        ...(clientName === undefined ? {} : { clientName }),
        ...(task === undefined ? {} : { task }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(isServerMode(ctx) ? { transport: 'remote-http' as const } : {}),
      });
      if (!begun.ok) {
        return errorResult('开启 AI 协作会话失败', begun.failure);
      }
      ctx.sessionId = begun.value.sessionId;
      ctx.sessionRoot = resolve(root);
      if (
        isServerMode(ctx) &&
        ctx.sessionOwnership !== undefined &&
        ctx.ownerTokenId !== undefined
      ) {
        ctx.sessionOwnership.bind(begun.value.sessionId, ctx.ownerTokenId);
      }
      return okResult(begun.value);
    }

    case 'end': {
      const explicitSessionId = optionalNonEmptyString(args['sessionId']);
      const ownershipError = assertRemoteSessionOwnership(ctx, explicitSessionId);
      if (ownershipError !== null) {
        return ownershipError;
      }
      const sessionId = explicitSessionId ?? boundSessionIdForRoot(ctx, root);
      if (sessionId === undefined) {
        return errorResult('结束会话必须提供 sessionId');
      }
      const summary = optionalNonEmptyString(args['summary']);
      const ended = await finishAiSession(root, {
        sessionId,
        deps: ctx.deps,
        ...(summary === undefined ? {} : { summary }),
      });
      if (!ended.ok) {
        return errorResult('结束 AI 协作会话失败', ended.failure);
      }
      ctx.sessionOwnership?.release(sessionId);
      if (ctx.sessionId === sessionId) {
        delete ctx.sessionId;
        delete ctx.sessionRoot;
      }
      return okResult(ended.value);
    }

    case 'force_unlock': {
      const confirmed = args['confirm'] === true || args['ackIChecked'] === true;
      if (!confirmed) {
        return errorResult('force_unlock 必须显式传入 confirm: true');
      }
      const descResult = await describeLockState(root);
      const description = descResult.ok
        ? descResult.value
        : {
            kind: 'unparsable' as const,
            pidAlive: false,
            safeToUnlock: false,
            safeToForceUnlock: false,
            lock: null,
            readable: false,
          };

      if (description.kind === 'none') {
        return okResult({ removed: false, description });
      }
      if (description.pidAlive) {
        return errorResult('持锁进程仍在运行，拒绝强制解锁', { description });
      }
      if (!description.safeToForceUnlock) {
        return errorResult('当前锁不允许通过协作接口强制解除', { description });
      }

      if (description.lock === null) {
        return errorResult('当前锁文件无法解析，拒绝通过协作接口盲删', { description });
      }
      const released = await releaseLockIfMatches(root, description.lock);
      if (!released) {
        return errorResult('锁状态已变化，拒绝强制解锁', { description });
      }
      if (ctx.sessionId === description.lock.sessionId) {
        delete ctx.sessionId;
        delete ctx.sessionRoot;
      }
      return okResult({
        removed: true,
        previousLock: description.lock,
        description,
      });
    }

    case 'get_focus': {
      const focus = await readAiFocus(root);
      return okResult({
        focus,
        stale: isAiFocusStale(focus, nowMs),
      });
    }

    case 'set_focus': {
      const rawKind = args['targetKind'];
      if (typeof rawKind !== 'string' || !VALID_FOCUS_KINDS.has(rawKind as AiFocusTargetKind)) {
        return errorResult('targetKind 必须是 page / block / work / asset / collection 之一', {
          received: rawKind ?? null,
        });
      }
      const pageId = optionalNonEmptyString(args['pageId']);
      const blockInstanceId = optionalNonEmptyString(args['blockInstanceId']);
      const workId = optionalNonEmptyString(args['workId']);
      const assetId = optionalNonEmptyString(args['assetId']);
      const collectionId = optionalNonEmptyString(args['collectionId']);
      const label = optionalNonEmptyString(args['label']);
      const selection: AiFocusSelection = {
        version: 1,
        targetKind: rawKind as AiFocusTargetKind,
        ...(pageId === undefined ? {} : { pageId }),
        ...(blockInstanceId === undefined ? {} : { blockInstanceId }),
        ...(workId === undefined ? {} : { workId }),
        ...(assetId === undefined ? {} : { assetId }),
        ...(collectionId === undefined ? {} : { collectionId }),
        ...(label === undefined ? {} : { label }),
        updatedAt: ctx.deps.now().toISOString(),
      };
      const saved = await writeAiFocus(root, selection);
      return okResult({ focus: saved });
    }
  }
}

export const SESSION_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_session_control',
      description:
        '管理 AI 协作会话锁（.lock）与焦点上下文（.studio/ai-focus.json）：支持查询锁与焦点状态（status/get_focus）、接管前清理并取锁（begin）、检查并收尾释放锁（end）、安全解除陈旧锁（force_unlock）以及更新焦点目标（set_focus）。',
      annotations: {
        title: '协作会话锁与焦点控制',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'begin', 'end', 'force_unlock', 'get_focus', 'set_focus'],
            description: '要执行的会话或焦点控制动作。',
          },
          root: { type: 'string', description: '可选：覆盖当前站点根目录绝对路径。' },
          sessionId: {
            type: 'string',
            description:
              '会话 ID（status/begin 可选；end 在同一 MCP 会话中可省略并自动沿用当前 sessionId，跨会话调用时必填）。',
          },
          clientName: { type: 'string', description: '外部 AI 客户端标识（begin 时写入 .lock）。' },
          task: { type: 'string', description: '当前接管任务说明（begin 时写入 .lock）。' },
          summary: {
            type: 'string',
            description: '收尾提交摘要（end 可选，禁止含时间戳或 UUID）。',
          },
          confirm: { type: 'boolean', description: 'force_unlock 确认开关，必须为 true。' },
          targetKind: {
            type: 'string',
            enum: ['page', 'block', 'work', 'asset', 'collection'],
            description: 'set_focus 的目标类型。',
          },
          pageId: { type: 'string' },
          blockInstanceId: { type: 'string' },
          workId: { type: 'string' },
          assetId: { type: 'string' },
          collectionId: { type: 'string' },
          label: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    handler: handleSessionControl,
  },
];
