/**
 * `psb mcp` AI 变更提案与暂存审核域工具集（ADR-0111 / Track 1D）。
 */

import {
  computeContentRevision,
  isProjectRoot,
  listProposals,
  readAiPolicy,
  readProposal,
} from '@psb/project-io';

import { applyProposal, discardProposal } from '../../proposal-engine.js';
import { buildElicitationPayload } from '../elicitation.js';
import {
  assertRemoteSessionOwnership,
  boundSessionIdForRoot,
  effectiveDeps,
  errorResult,
  okResult,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolEntry,
} from './shared.js';

async function missingProposalIdResult(
  ctx: McpRuntimeContext,
  root: string,
  action: 'inspect' | 'apply' | 'discard',
): Promise<McpToolCallResult> {
  const message = `${action} 操作必须提供 proposalId`;
  const listed = await listProposals(root);
  const candidates = listed.ok
    ? listed.value.filter((proposal) =>
        action === 'inspect'
          ? true
          : proposal.status === 'pending' || proposal.status === 'partially-applied',
      )
    : [];
  if (candidates.length === 0) {
    return errorResult(message);
  }
  const elicitation = buildElicitationPayload(
    {
      title: '请选择目标提案',
      prompt: `当前有 ${String(candidates.length)} 个可选提案，请确认要操作的 proposalId：`,
      fieldName: 'proposalId',
      options: candidates.map((proposal) => ({
        id: proposal.id,
        label: proposal.title,
        description: `${proposal.status} · ${String(proposal.items.length)} 项改动`,
      })),
      ...(candidates[0] === undefined ? {} : { defaultOptionId: candidates[0].id }),
    },
    ctx.supportsElicitation === true,
  );
  return errorResult(message, { elicitation });
}

async function handleManageProposals(
  ctx: McpRuntimeContext,
  args: Record<string, unknown>,
): Promise<McpToolCallResult> {
  const root = targetRootOf(ctx, args);
  if (!(await isProjectRoot(root))) {
    return errorResult('目标目录不是有效的摄影站点项目', {
      errorKind: 'precondition',
      precondition: { reason: 'not-a-project', path: root },
    });
  }

  const action = args['action'];
  const deps = effectiveDeps(ctx.deps);

  switch (action) {
    case 'get_policy': {
      const policy = await readAiPolicy(root, deps.now);
      if (!policy.ok) {
        return errorResult('无法读取 AI 安全策略配置', policy.diagnostics);
      }
      const rev = await computeContentRevision(root, deps.now);
      return okResult({
        root,
        policy: policy.value,
        ...(rev.ok ? { currentRevision: rev.value.revision } : {}),
      });
    }

    case 'set_policy': {
      return errorResult('AI 安全档位只能由人类在工作台界面中修改', {
        errorKind: 'precondition',
        precondition: { reason: 'human-only-policy', path: '.studio/ai-policy.json' },
      });
    }

    case 'list': {
      const [listed, policy, rev] = await Promise.all([
        listProposals(root),
        readAiPolicy(root, deps.now),
        computeContentRevision(root, deps.now),
      ]);
      if (!listed.ok) {
        return errorResult('无法列出暂存提案', listed.diagnostics);
      }
      return okResult({
        root,
        proposals: listed.value,
        ...(policy.ok ? { policy: policy.value } : {}),
        ...(rev.ok ? { currentRevision: rev.value.revision } : {}),
      });
    }

    case 'inspect': {
      const proposalId = typeof args['proposalId'] === 'string' ? args['proposalId'] : '';
      if (proposalId === '') {
        return missingProposalIdResult(ctx, root, 'inspect');
      }
      const read = await readProposal(root, proposalId);
      if (!read.ok) {
        return errorResult('非法的提案 ID 或提案文件损坏', read.diagnostics);
      }
      if (read.value === null) {
        return errorResult(`找不到提案：${proposalId}`, {
          errorKind: 'precondition',
          precondition: { reason: 'not-found', path: `.studio/ai-proposals/${proposalId}.json` },
        });
      }
      const rev = await computeContentRevision(root, deps.now);
      const currentRevision = rev.ok ? rev.value.revision : null;
      return okResult({
        root,
        proposal: read.value,
        currentRevision,
        isStale: currentRevision !== null && read.value.baseRevision !== currentRevision,
      });
    }

    case 'apply': {
      const policy = await readAiPolicy(root, deps.now);
      if (!policy.ok) {
        return errorResult('无法读取 AI 安全策略配置，已禁止自动采纳提案', {
          errorKind: 'precondition',
          precondition: { reason: 'human-approval-required', path: '.studio/ai-policy.json' },
        });
      }
      if (policy.value.safetyTier !== 'auto') {
        return errorResult('当前安全档位下必须由人类在工作台提案箱确认采纳', {
          errorKind: 'precondition',
          precondition: {
            reason: 'human-approval-required',
            path: '.studio/ai-policy.json',
            safetyTier: policy.value.safetyTier,
          },
        });
      }
      const proposalId = typeof args['proposalId'] === 'string' ? args['proposalId'] : '';
      if (proposalId === '') {
        return missingProposalIdResult(ctx, root, 'apply');
      }
      const itemIds = Array.isArray(args['itemIds'])
        ? args['itemIds'].filter((item): item is string => typeof item === 'string')
        : undefined;
      const expectedRevision =
        typeof args['expectedRevision'] === 'string' ? args['expectedRevision'] : undefined;
      const noCommit = args['noCommit'] === true;

      const explicitSessionId =
        typeof args['sessionId'] === 'string' && args['sessionId'].trim() !== ''
          ? args['sessionId'].trim()
          : undefined;
      const ownershipError = assertRemoteSessionOwnership(ctx, explicitSessionId);
      if (ownershipError !== null) {
        return ownershipError;
      }
      const sessionId = explicitSessionId ?? boundSessionIdForRoot(ctx, root);
      const applied = await applyProposal(root, proposalId, itemIds, deps, {
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        noCommit,
        requireAutoTier: true,
        ...(sessionId === undefined || sessionId === '' ? {} : { sessionId }),
      });
      if (!applied.ok) {
        return errorResult('采纳提案失败', applied.failure);
      }
      return okResult({
        root,
        proposal: applied.value.proposal,
        commitId: applied.value.commitId,
        revision: applied.value.revision,
        touchedPaths: applied.value.touchedPaths,
        event: {
          type: 'proposal.resolved',
          proposalId: applied.value.proposal.id,
          status: applied.value.proposal.status,
        },
      });
    }

    case 'discard': {
      const proposalId = typeof args['proposalId'] === 'string' ? args['proposalId'] : '';
      if (proposalId === '') {
        return missingProposalIdResult(ctx, root, 'discard');
      }
      const explicitSessionId =
        typeof args['sessionId'] === 'string' && args['sessionId'].trim() !== ''
          ? args['sessionId'].trim()
          : undefined;
      const ownershipError = assertRemoteSessionOwnership(ctx, explicitSessionId);
      if (ownershipError !== null) {
        return ownershipError;
      }
      const sessionId = explicitSessionId ?? boundSessionIdForRoot(ctx, root);
      const discarded = await discardProposal(root, proposalId, deps, {
        ...(sessionId === undefined || sessionId === '' ? {} : { sessionId }),
      });
      if (!discarded.ok) {
        return errorResult('丢弃提案失败', discarded.failure);
      }
      return okResult({
        root,
        proposal: discarded.value.proposal,
        event: {
          type: 'proposal.resolved',
          proposalId: discarded.value.proposal.id,
          status: 'discarded',
        },
      });
    }

    default:
      return errorResult(
        'action 必须是 list | inspect | apply | discard | get_policy | set_policy',
      );
  }
}

export const PROPOSALS_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_manage_proposals',
      description:
        '查询 AI 写入安全档位（auto / tiered / staging），并列出、检查、丢弃 `.studio/ai-proposals` 中的待审变更提案；set_policy 仅限人类在工作台修改，非 auto 档位的 apply 须由人类在工作台提案箱确认。',
      annotations: {
        title: '管理 AI 变更提案与安全把关档位',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        type: 'object',
        required: ['action'],
        properties: {
          root: { type: 'string' },
          action: {
            type: 'string',
            enum: ['list', 'inspect', 'apply', 'discard', 'get_policy', 'set_policy'],
          },
          proposalId: { type: 'string', description: 'inspect / apply / discard 必填提案 ID。' },
          itemIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'apply 时可选：仅采纳勾选的提案条目 ID 列表。',
          },
          expectedRevision: {
            type: 'string',
            description: 'If-Match 乐观并发修订指纹，不一致时拒绝采纳。',
          },
          safetyTier: {
            type: 'string',
            enum: ['auto', 'tiered', 'staging'],
            description: '仅保留参数占位：MCP 禁止调用 set_policy 修改安全档位。',
          },
          noCommit: { type: 'boolean', default: false },
          sessionId: {
            type: 'string',
            description: '可选：当前活跃 AI 协作会话 ID（用于重入同会话写入锁）。',
          },
        },
        additionalProperties: false,
      },
    },
    handler: handleManageProposals,
  },
];
