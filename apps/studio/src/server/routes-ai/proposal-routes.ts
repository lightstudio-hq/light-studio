/**
 * AI 安全把关策略、暂存提案列表、虚拟对比预览与应用/丢弃路由（ADR-0111 / Track 1D）。
 *
 * - `GET /api/ai/policy`
 * - `POST /api/ai/policy`
 * - `GET /api/proposals`
 * - `GET /api/proposals/:id/preview`
 * - `POST /api/proposals/:id/apply`
 * - `POST /api/proposals/:id/discard`
 */

import {
  computeContentRevision,
  isSafetyTier,
  isValidProposalId,
  listProposals,
  readAiPolicy,
  readProposal,
  writeAiPolicy,
  type ProposalRecord,
} from '@psb/project-io';
import { applyProposal, discardProposal } from '@psb/skill-cli';

import { renderProposalPreview } from '../block-preview.js';
import { isRecord, notFound, sendEnvelope, sendTransportFailure, usageFailure } from '../http.js';
import { failureOf, ioFailure, preconditionFailure } from '../state.js';
import type { StudioEnvelope } from '../types.js';
import type { AiRouteContext } from './types.js';

export async function handleProposalRoutes(ctx: AiRouteContext): Promise<boolean> {
  if (ctx.pathname === '/api/ai/policy') {
    if (ctx.method === 'GET') {
      await ctx.respondRead(async () => {
        const root = ctx.deps.service.root;
        if (root === null) {
          sendEnvelope(ctx.res, ctx.notOpen());
          return;
        }
        const policy = await readAiPolicy(root, ctx.deps.service.importDeps.now);
        if (!policy.ok) {
          sendEnvelope(ctx.res, preconditionFailure('invalid-state', '.studio/ai-policy.json'));
          return;
        }
        sendEnvelope(ctx.res, { ok: true, value: policy.value });
      });
      return true;
    }

    if (ctx.method === 'POST') {
      await ctx.respondWrite(async (body) => {
        const root = ctx.deps.service.root;
        if (root === null) {
          sendEnvelope(ctx.res, ctx.notOpen());
          return;
        }
        if (!isRecord(body)) {
          sendEnvelope(ctx.res, usageFailure('body', 'object', ctx.describeType(body)));
          return;
        }
        const tier = body['safetyTier'];
        if (!isSafetyTier(tier)) {
          sendEnvelope(
            ctx.res,
            usageFailure(
              'safetyTier',
              'auto | tiered | staging',
              typeof tier === 'string' ? tier : ctx.describeType(tier),
            ),
          );
          return;
        }
        const written = await writeAiPolicy(root, tier, ctx.deps.service.importDeps.now);
        if (!written.ok) {
          sendEnvelope(ctx.res, ioFailure(new Error('无法写入 .studio/ai-policy.json')));
          return;
        }
        await ctx.deps.collabSync?.refreshBaseline(['policy']);
        sendEnvelope(ctx.res, { ok: true, value: written.value });
      });
      return true;
    }

    sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
    return true;
  }

  if (ctx.pathname === '/api/proposals') {
    await ctx.respondRead(async () => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      const [listed, policy, rev] = await Promise.all([
        listProposals(root),
        readAiPolicy(root, ctx.deps.service.importDeps.now),
        computeContentRevision(root, ctx.deps.service.importDeps.now),
      ]);
      if (!listed.ok) {
        sendEnvelope(ctx.res, ioFailure(new Error('无法读取 .studio/ai-proposals')));
        return;
      }
      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          proposals: listed.value,
          ...(policy.ok ? { policy: policy.value } : {}),
          ...(rev.ok ? { currentRevision: rev.value.revision } : {}),
        },
      });
    });
    return true;
  }

  const previewMatch = /^\/api\/proposals\/([^/]+)\/preview$/u.exec(ctx.pathname);
  if (previewMatch !== null) {
    await ctx.respondRead(async () => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(previewMatch[1] ?? '');
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!isValidProposalId(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'proposal-id', id));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      const read = await readProposal(root, id);
      if (!read.ok) {
        sendEnvelope(ctx.res, usageFailure('id', 'proposal-id', id));
        return;
      }
      if (read.value === null) {
        sendEnvelope(
          ctx.res,
          failureOf({
            errorKind: 'precondition',
            precondition: { reason: 'not-found', path: `.studio/ai-proposals/${id}.json` },
          }),
        );
        return;
      }

      const rawItemIds = ctx.url.searchParams.get('itemIds');
      const selectedItemIds =
        rawItemIds === null
          ? undefined
          : rawItemIds.trim() === ''
            ? []
            : rawItemIds
                .split(',')
                .map((s) => s.trim())
                .filter((s) => s.length > 0);

      const rendered = await renderProposalPreview({
        proposal: read.value,
        ...(selectedItemIds === undefined ? {} : { selectedItemIds }),
        locale: ctx.url.searchParams.get('locale'),
        productionStyleFamilyRoots: ctx.deps.service.productionStyleFamilyRoots,
        runtimeVendorRoots: ctx.deps.service.runtimeVendorRoots,
        projectRoot: root,
        assetStore: ctx.blockPreviewAssets,
        appVersion: ctx.deps.service.appVersion,
      });

      if (!rendered.ok) {
        sendEnvelope(ctx.res, rendered.failure, rendered.status);
        return;
      }

      const side = ctx.url.searchParams.get('side');
      if (side === 'before' || side === 'after') {
        ctx.sendHtml(side === 'before' ? rendered.beforeHtml : rendered.afterHtml);
        return;
      }

      sendEnvelope(ctx.res, {
        ok: true,
        value: {
          proposalId: rendered.proposalId,
          pageId: rendered.pageId,
          pageTitle: rendered.pageTitle,
          beforeHtml: rendered.beforeHtml,
          afterHtml: rendered.afterHtml,
        },
      });
    });
    return true;
  }

  const applyMatch = /^\/api\/proposals\/([^/]+)\/apply$/u.exec(ctx.pathname);
  if (applyMatch !== null) {
    await ctx.respondWrite(async (body) => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(applyMatch[1] ?? '');
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!isValidProposalId(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'proposal-id', id));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }
      if (body !== undefined && !isRecord(body)) {
        sendEnvelope(ctx.res, usageFailure('body', 'object', ctx.describeType(body)));
        return;
      }

      const payload = body ?? {};
      let itemIds: readonly string[] | undefined;
      if (payload['itemIds'] !== undefined) {
        if (
          !Array.isArray(payload['itemIds']) ||
          !payload['itemIds'].every((entry) => typeof entry === 'string')
        ) {
          sendEnvelope(
            ctx.res,
            usageFailure('itemIds', 'string[]', ctx.describeType(payload['itemIds'])),
          );
          return;
        }
        itemIds = payload['itemIds'];
      }
      let expectedRevision: string | undefined;
      if (payload['expectedRevision'] !== undefined) {
        if (
          typeof payload['expectedRevision'] !== 'string' ||
          payload['expectedRevision'].trim() === ''
        ) {
          sendEnvelope(
            ctx.res,
            usageFailure(
              'expectedRevision',
              'non-empty string',
              ctx.describeType(payload['expectedRevision']),
            ),
          );
          return;
        }
        expectedRevision = payload['expectedRevision'];
      }
      const noCommit = payload['noCommit'] === true;

      const outcome = await applyProposal(root, id, itemIds, ctx.deps.service.kernelDeps, {
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(noCommit ? { noCommit: true } : {}),
      });

      if (!outcome.ok) {
        sendEnvelope(ctx.res, failureOf(outcome.failure));
        return;
      }

      const proposal: ProposalRecord = outcome.value.proposal;
      const touchedPaths = outcome.value.touchedPaths;
      const publishResults = outcome.value.publishResults;
      if (publishResults !== undefined) {
        for (const pub of publishResults) {
          if (
            pub['mode'] === 'publish' &&
            typeof pub['publishId'] === 'string' &&
            Array.isArray(pub['locales'])
          ) {
            const locales = pub['locales'].filter(
              (entry): entry is string => typeof entry === 'string',
            );
            const synced = await ctx.deps.service.notifyPublished({
              root,
              publishId: pub['publishId'],
              locales,
            });
            if (!synced.ok) {
              sendEnvelope(ctx.res, preconditionFailure('invalid-state', synced.errorKind));
              return;
            }
          }
        }
      }
      if (touchedPaths.length > 0) {
        ctx.deps.service.importDeps.onFilesWritten(touchedPaths);
      }
      ctx.deps.service.bumpRevision();

      const resolvedStatus =
        proposal.status === 'applied' || proposal.status === 'partially-applied'
          ? proposal.status
          : 'applied';
      ctx.deps.hub.broadcast({
        type: 'proposal.resolved',
        proposalId: proposal.id,
        status: resolvedStatus,
      });
      await ctx.deps.collabSync?.refreshBaseline(['proposals']);

      const envelope: StudioEnvelope = {
        ok: true,
        value: {
          proposal,
          commitId: outcome.value.commitId ?? null,
          revision: outcome.value.revision ?? null,
          touchedPaths,
          ...(publishResults === undefined ? {} : { publishResults }),
        },
      };
      sendEnvelope(ctx.res, envelope);
    });
    return true;
  }

  const discardMatch = /^\/api\/proposals\/([^/]+)\/discard$/u.exec(ctx.pathname);
  if (discardMatch !== null) {
    await ctx.respondWrite(async () => {
      if (ctx.hasEncodedTraversal(ctx.rawPathname)) {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(discardMatch[1] ?? '');
      } catch {
        sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
        return;
      }
      if (!isValidProposalId(id)) {
        sendEnvelope(ctx.res, usageFailure('id', 'proposal-id', id));
        return;
      }
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }

      const outcome = await discardProposal(root, id, ctx.deps.service.kernelDeps);

      if (!outcome.ok) {
        sendEnvelope(ctx.res, failureOf(outcome.failure));
        return;
      }

      const proposal: ProposalRecord = outcome.value.proposal;
      ctx.deps.hub.broadcast({
        type: 'proposal.resolved',
        proposalId: proposal.id,
        status: 'discarded',
      });
      await ctx.deps.collabSync?.refreshBaseline(['proposals']);

      sendEnvelope(ctx.res, {
        ok: true,
        value: { proposal },
      });
    });
    return true;
  }

  return false;
}
