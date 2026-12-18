import {
  MAX_TASTE_FILE_BYTES,
  buildHeuristicTasteProfile,
  readProjectDocument,
  readTasteProfileOutcome,
  writeTasteProfile,
} from '@psb/project-io';
import { loadContentTolerant } from '@psb/skill-cli';

import { notFound, sendEnvelope, sendTransportFailure, usageFailure } from '../http.js';
import { ioFailure } from '../state.js';
import type { AiRouteContext } from './types.js';

/** 摄影师站风偏好（`.studio/TASTE.md`）读写路由（Track 1E）。 */
export async function handleTasteRoutes(ctx: AiRouteContext): Promise<boolean> {
  if (ctx.pathname !== '/api/ai/taste') {
    return false;
  }

  if (ctx.method === 'GET') {
    await ctx.respondRead(async () => {
      const root = ctx.deps.service.root;
      if (root === null) {
        sendEnvelope(ctx.res, ctx.notOpen());
        return;
      }

      const stored = await readTasteProfileOutcome(root);
      if (!stored.ok) {
        if (stored.reason === 'too-large' || stored.reason === 'invalid') {
          sendEnvelope(
            ctx.res,
            usageFailure('taste', `TasteProfile (<= ${MAX_TASTE_FILE_BYTES} bytes)`, stored.detail),
          );
          return;
        }
        sendEnvelope(ctx.res, ioFailure(new Error(stored.detail)));
        return;
      }
      if (stored.profile !== null) {
        sendEnvelope(ctx.res, { ok: true, value: stored.profile });
        return;
      }

      let project = null;
      let works: Awaited<ReturnType<typeof loadContentTolerant>>['value']['works'] = [];
      let collections: Awaited<ReturnType<typeof loadContentTolerant>>['value']['collections'] = [];

      try {
        const doc = await readProjectDocument(root);
        if (doc.ok) {
          project = doc.value.value;
        }
        const content = await loadContentTolerant(root, { skipPages: true });
        works = content.value.works;
        collections = content.value.collections;
      } catch {
        // 容错回退：未初始化或部分损坏时仍可生成确定性默认站风草稿
      }

      const heuristic = buildHeuristicTasteProfile({
        project,
        works,
        collections,
        now: ctx.deps.service.importDeps.now,
      });
      sendEnvelope(ctx.res, { ok: true, value: heuristic });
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

      const saved = await writeTasteProfile(root, body, ctx.deps.service.importDeps.now);
      if (!saved.ok) {
        if (saved.reason === 'too-large' || saved.reason === 'invalid') {
          sendEnvelope(
            ctx.res,
            usageFailure('taste', `TasteProfile (<= ${MAX_TASTE_FILE_BYTES} bytes)`, saved.detail),
          );
          return;
        }
        sendEnvelope(ctx.res, ioFailure(new Error(saved.detail)));
        return;
      }

      sendEnvelope(ctx.res, { ok: true, value: saved.profile });
    });
    return true;
  }

  sendTransportFailure(ctx.res, notFound(`${ctx.method} ${ctx.pathname}`));
  return true;
}
