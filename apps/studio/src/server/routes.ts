/**
 * 路由分发（studio-http.md §3 的路由表，一一对应）。
 *
 * 每个请求的过门顺序：鉴权（token/来路）→ SSE / 预览（GET 专用）→ API 表
 * （写路由再过「POST + JSON」这道门）。表里没有的路径与方法统一 404——契约里
 * 业务失败统一 200，只有鉴权与路由错误才动用 401/403/404。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';

import { isProjectRoot } from '@psb/project-io';
import { createMcpServer } from '@psb/skill-cli';

import { checkAuth, checkBinaryChunkCsrf, isJsonWriteRequest, normalizeOrigin } from './auth.js';
import { streamProjectBackupArchive } from './backup-archive.js';
import type { BackupRestoreManager } from './backup-restore.js';
import {
  BlockPreviewAssetStore,
  readBlockPreviewAsset,
  renderCompositionPreview,
  renderSingleBlockPreview,
  renderStarterPreview,
} from './block-preview.js';
import { readBlockThumb } from './block-thumb.js';
import {
  assignTopic,
  batchCreateWorks,
  batchUpdateAssets,
  createCollection,
  createPage,
  createWork,
  deleteCollection,
  deletePage,
  deleteWork,
  duplicatePage,
  readAssetDetail,
  readLibrary,
  readPageContent,
  readPageFallbackDigests,
  readWorkContent,
  reapplyProjectMediaProtection,
  removeWorksFromCollection,
  setHomePage,
  updatePageAddress,
  updatePageStructure,
  updateWorkAddress,
} from './content.js';
import { exportSiteZip } from './export.js';
import { checkExportedSiteForStudio } from './export-check.js';
import { buildHealthPayload } from './health.js';
import {
  clearDeploySnapshotsForStudio,
  DeployTaskRegistry,
  planDeployForStudio,
  preflightDeployForStudio,
  readDeployOverviewForStudio,
  readDeployTaskStatusForStudio,
  saveDeployTargetForStudio,
  startDeployRollbackForStudio,
  startDeploySyncForStudio,
} from './deploy-sync.js';
import {
  discardRequestBodyBounded,
  isRecord,
  MAX_DISCARD_BYTES,
  notFound,
  readJsonBody,
  sendBinary,
  sendEnvelope,
  sendEnvelopeWithHeaders,
  sendNotModified,
  sendTransportFailure,
  usageFailure,
} from './http.js';
import {
  applyImport,
  rescanAssetsExif,
  scanDirectory,
  scheduleVariantCompletion,
  type VariantCompletionManager,
} from './import.js';
import {
  isImageWidth,
  isImportThumbWidth,
  readAssetImage,
  readImportThumb,
  type ImageWidth,
  type ImportThumbWidth,
  type MediaSession,
  type ScanSessionEntry,
} from './media.js';
import { resolvePreviewPath, servePreviewFile } from './preview.js';
import { readLatestPublishRecord } from './publish.js';
import type { AuthActionResponse, ServerAuthManager } from './server-auth.js';
import { initServerProject, type ServerLifecycleMutex } from './server-init.js';
import { serveUiRequest } from './static.js';
import { listSiteTemplatesCatalog } from './site-templates-api.js';
import {
  executeStyleSwap,
  readStyleSwapSnapshotSummary,
  restoreStyleSwapSnapshot,
} from './style-swap.js';
import { duplicateTemplate, listTemplates, swapTemplate } from './template.js';
import { blocksCatalog, compositionsCatalog } from './catalog.js';
import type { EventHub } from './tasks.js';
import { preconditionFailure, type StudioService } from './state.js';
import type {
  ReleaseLinkAdapter,
  StudioAuthMode,
  StudioEnvelope,
  StudioRuntimeMode,
} from './types.js';
import type { UploadManager } from './upload.js';
import {
  createPosixReleaseLinkAdapter,
  readWebReleases,
  rollbackWebRelease,
} from './web-release.js';
import {
  applyMcpClientConfig,
  AUTO_APPLY_CLIENTS,
  buildMcpPresets,
  isMcpClientId,
  type McpConfigEnv,
} from './mcp-config.js';
import {
  appendMcpAuditEvent,
  getMcpSecurityGuard,
  isMcpCallAllowedForScope,
  readMcpAuditEvents,
  type McpAuditFilter,
} from './mcp-security.js';
import { getRemoteMcpSessionStore } from './mcp-sessions.js';
import { McpTokenManager } from './mcp-tokens.js';
import type { CollabSyncTracker } from './collab-sync.js';
import { extractTrustedClientIp } from './server-auth.js';
import { handleAssetTrashRoutes } from './asset-trash-routes.js';
import { handleTimelineRestoreRoutes } from './timeline-restore-routes.js';
import { handleOnboardingRoutes } from './routes-ai/onboarding-routes.js';
import { handleProposalRoutes } from './routes-ai/proposal-routes.js';
import { handlePrototypeRoutes } from './routes-ai/prototype-routes.js';
import { handleSessionRoutes } from './routes-ai/session-routes.js';
import { handleTasteRoutes } from './routes-ai/taste-routes.js';
import type { AiRouteContext, AiRouteHandler } from './routes-ai/types.js';

/** 事件流订阅：`/api/events`（token 照查——EventSource 带不了头，客户端用 fetch 流）。 */
function openEventStream(
  res: ServerResponse,
  hub: EventHub,
  meta?: { readonly sid?: string },
): void {
  if (res.destroyed || res.writableEnded) {
    return;
  }
  if (hub.isFull) {
    const payload = JSON.stringify({
      ok: false,
      errorKind: 'env',
      env: { detail: 'SSE client limit reached' },
    });
    res.writeHead(503, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(payload)),
    });
    res.end(payload);
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  hub.add(res, meta);
}

export interface RouterDeps {
  readonly token: string;
  readonly service: StudioService;
  readonly hub: EventHub;
  /** 扫描会话与缩略图 LRU（studio-http.md §3 的 `/api/import/thumb/:sha`）。 */
  readonly media: MediaSession;
  /** 受控后台派生补齐管理器（V-08 / P2-11）。 */
  readonly variantCompletion?: VariantCompletionManager;
  /** 单块实时预览有界子资源 LRU（studio-http.md §3 的 `/api/blocks/preview-asset/:hash`）。 */
  readonly blockPreviewAssets?: BlockPreviewAssetStore;
  readonly startedAt: string;
  /** `/api/health` 的 `version`（Studio 服务自身版本，非 `psb` 版本）。 */
  readonly version: string;
  /**
   * 生产模式界面目录（Wave 7 S1）：有值时非 `/api/*` 的 GET 走静态文件与
   * `index.html` 兜底；没有值时行为与开发/测试路径完全一致。
   */
  readonly uiDir?: string;
  readonly runtimeMode?: StudioRuntimeMode;
  readonly authMode?: StudioAuthMode;
  readonly uiBasePrefix?: string;
  readonly adminOrigin?: string;
  readonly serverAuth?: ServerAuthManager;
  readonly uploadManager?: UploadManager;
  readonly backupRestoreManager?: BackupRestoreManager;
  readonly pinnedProjectRoot?: string;
  readonly lifecycleMutex?: ServerLifecycleMutex;
  readonly webRoot?: string;
  readonly releaseLinkAdapter?: ReleaseLinkAdapter;
  readonly mcpConfigEnv?: McpConfigEnv;
  readonly deployFetchImpl?: typeof fetch;
  readonly deployTaskRegistry?: DeployTaskRegistry;
  readonly collabSync?: CollabSyncTracker;
  readonly onProjectOpened?: (root: string) => Promise<void>;
}

function isDesktopOnlyRoute(pathname: string): boolean {
  return (
    pathname === '/api/open' ||
    pathname === '/api/import/scan' ||
    pathname === '/api/import/apply' ||
    pathname === '/api/export' ||
    pathname === '/api/check-export' ||
    pathname === '/api/mcp/apply' ||
    pathname === '/api/deploy' ||
    pathname.startsWith('/api/deploy/') ||
    /^\/api\/import\/thumb\/[^/]+$/u.test(pathname)
  );
}

const fallbackBlockPreviewAssets = new BlockPreviewAssetStore();
const fallbackDeployTasks = new DeployTaskRegistry();

const AI_ROUTE_HANDLERS: readonly AiRouteHandler[] = [
  handleSessionRoutes,
  handleAssetTrashRoutes,
  handleTimelineRestoreRoutes,
  handleOnboardingRoutes,
  handleProposalRoutes,
  handleTasteRoutes,
  handlePrototypeRoutes,
];

function hasEncodedTraversal(rawPathname: string): boolean {
  return /(?:%2e|%2f|%5c|\.\.|\\)/iu.test(rawPathname);
}

export async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  deps: RouterDeps,
): Promise<void> {
  const rawPathname = (req.url ?? '/').split('?')[0] ?? '/';
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  const method = req.method ?? 'GET';
  const runtimeMode = deps.runtimeMode ?? 'desktop';
  const authMode = deps.authMode ?? 'desktop-token';

  // 生产模式（S1 / ADR-0097）：界面静态文件与 API 同源。静态面不是业务数据、也不在
  // 令牌/会话契约里，只有 `/api/*` 过鉴权门；开发路径（无 uiDir）保持原顺序。
  const apiPath = pathname === '/api' || pathname.startsWith('/api/');
  if (!apiPath && deps.uiDir !== undefined) {
    // 静态面用**原始** pathname：`new URL` 会把 `%2e%2e` 规范化成普通路径，
    // 那样就分不清「编码的穿越」与「合法文件」；原始串交给 static.ts 严格判定。
    await serveUiRequest(res, deps.uiDir, rawPathname, method, deps.uiBasePrefix ?? '/');
    return;
  }

  if (authMode === 'server-session') {
    if (deps.serverAuth === undefined) {
      sendTransportFailure(
        res,
        {
          status: 401,
          body: { ok: false, errorKind: 'precondition', reason: 'session' },
        },
        req,
      );
      return;
    }
    const authFailure = await deps.serverAuth.checkRequestAuth(req, pathname, method);
    if (authFailure !== null) {
      sendTransportFailure(res, authFailure, req);
      return;
    }
  } else {
    const auth = checkAuth(req.headers, deps.token);
    if (auth !== null) {
      sendTransportFailure(res, auth, req);
      return;
    }
  }

  // 自托管模式下显式拦截 5 类桌面专属路由（鉴权后、业务分发前）。
  if (runtimeMode === 'server' && isDesktopOnlyRoute(pathname)) {
    sendTransportFailure(
      res,
      {
        status: 403,
        body: {
          ok: false,
          errorKind: 'precondition',
          reason: 'desktop-only',
          precondition: { reason: 'desktop-only' },
        },
      },
      req,
    );
    return;
  }

  if (pathname === '/api/mcp') {
    await handleRemoteMcpRoute(req, res, method, runtimeMode, deps);
    return;
  }

  if (pathname === '/api/mcp/tokens') {
    if (runtimeMode === 'desktop') {
      sendTransportFailure(res, serverOnlyFailure());
      return;
    }
    const tokenManager = new McpTokenManager({
      now: deps.service.importDeps.now,
      newId: deps.service.importDeps.newId,
    });
    if (method === 'GET') {
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        try {
          sendEnvelope(res, {
            ok: true,
            value: { tokens: await tokenManager.listTokens(deps.service.root) },
          });
        } catch {
          sendRawJson(res, 503, {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'mcp-token-store-corrupt' },
          });
        }
      });
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
        return;
      }
      const allowedKeys = new Set(['label', 'scope', 'expiresAt']);
      const extra = Object.keys(body).filter((key) => !allowedKeys.has(key));
      if (extra.length > 0) {
        sendEnvelope(
          res,
          usageFailure(extra[0]!, 'only label, scope, expiresAt are allowed', 'unexpected-field'),
        );
        return;
      }
      const issued = await tokenManager.issueToken(deps.service.root, body['label'], {
        ...(Object.hasOwn(body, 'scope') ? { scope: body['scope'] } : {}),
        ...(Object.hasOwn(body, 'expiresAt') ? { expiresAt: body['expiresAt'] } : {}),
      });
      if (!issued.ok) {
        if (issued.code === 'store-corrupt') {
          sendRawJson(res, 503, {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'mcp-token-store-corrupt' },
          });
          return;
        }
        if (issued.code === 'token-limit') {
          sendEnvelope(res, {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'token-limit' },
          });
          return;
        }
        const badField = issued.field ?? 'label';
        sendEnvelope(res, usageFailure(badField, issued.reason, describeType(body[badField])));
        return;
      }
      sendEnvelope(res, {
        ok: true,
        value: {
          token: issued.token,
          plaintextToken: issued.plaintextToken,
        },
      });
    });
    return;
  }

  const mcpTokenRevokeMatch = /^\/api\/mcp\/tokens\/([^/]+)\/revoke$/u.exec(pathname);
  if (mcpTokenRevokeMatch !== null) {
    if (runtimeMode === 'desktop') {
      sendTransportFailure(res, serverOnlyFailure());
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
        sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
        return;
      }
      let tokenId: string;
      try {
        tokenId = decodeURIComponent(mcpTokenRevokeMatch[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const tokenManager = new McpTokenManager({
        now: deps.service.importDeps.now,
        newId: deps.service.importDeps.newId,
      });
      const revoked = await tokenManager.revokeToken(deps.service.root, tokenId);
      if (!revoked.ok) {
        if (revoked.reason === 'store-corrupt') {
          sendRawJson(res, 503, {
            ok: false,
            errorKind: 'precondition',
            precondition: { reason: 'mcp-token-store-corrupt' },
          });
          return;
        }
        sendEnvelope(res, {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'not-found' },
        });
        return;
      }
      getRemoteMcpSessionStore(deps.service).revokeToken(revoked.tokenId);
      sendEnvelope(res, {
        ok: true,
        value: {
          revoked: true,
          tokenId: revoked.tokenId,
        },
      });
    });
    return;
  }

  if (pathname === '/api/mcp/audit') {
    if (runtimeMode === 'desktop') {
      sendTransportFailure(res, serverOnlyFailure());
      return;
    }
    if (method !== 'GET') {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await respondRead(res, method, pathname, async () => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      const rawLimit = url.searchParams.get('limit');
      let limit: number | undefined;
      if (rawLimit !== null) {
        if (!/^\d+$/u.test(rawLimit)) {
          sendEnvelope(res, usageFailure('limit', 'integer between 1 and 200', rawLimit));
          return;
        }
        const parsedLimit = Number.parseInt(rawLimit, 10);
        if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
          sendEnvelope(res, usageFailure('limit', 'integer between 1 and 200', rawLimit));
          return;
        }
        limit = parsedLimit;
      }
      const rawFilter = url.searchParams.get('filter');
      let filter: McpAuditFilter | undefined;
      if (rawFilter !== null) {
        if (rawFilter !== 'all' && rawFilter !== 'blocked') {
          sendEnvelope(res, usageFailure('filter', 'all | blocked', rawFilter));
          return;
        }
        filter = rawFilter;
      }
      const rawTokenId = url.searchParams.get('tokenId');
      let tokenId: string | undefined;
      if (rawTokenId !== null) {
        const trimmed = rawTokenId.trim();
        if (trimmed.length === 0 || trimmed.length > 64) {
          sendEnvelope(res, usageFailure('tokenId', 'non-empty string up to 64 chars', rawTokenId));
          return;
        }
        tokenId = trimmed;
      }
      const audit = await readMcpAuditEvents(deps.service.root, {
        ...(limit === undefined ? {} : { limit }),
        ...(filter === undefined ? {} : { filter }),
        ...(tokenId === undefined ? {} : { tokenId }),
      });
      sendEnvelope(res, { ok: true, value: audit });
    });
    return;
  }

  if (pathname === '/api/events') {
    if (method !== 'GET') {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    if (authMode === 'server-session' && deps.serverAuth !== undefined) {
      const session = await deps.serverAuth.authenticateRequest(req);
      if (res.destroyed || res.writableEnded) {
        return;
      }
      if (session === null) {
        sendTransportFailure(res, {
          status: 401,
          body: { ok: false, errorKind: 'precondition', reason: 'session' },
        });
        return;
      }
      openEventStream(res, deps.hub, { sid: session.sid });
      return;
    }
    openEventStream(res, deps.hub);
    return;
  }

  const aiRouteContext: AiRouteContext = {
    req,
    res,
    url,
    rawPathname,
    pathname,
    method,
    runtimeMode,
    authMode,
    deps,
    blockPreviewAssets: deps.blockPreviewAssets ?? fallbackBlockPreviewAssets,
    hasEncodedTraversal,
    respondRead: (respond) => respondRead(res, method, pathname, respond),
    respondWrite: (handle) => respondWrite(res, req, method, pathname, handle),
    sendHtml: (html, contentType = 'text/html; charset=utf-8', status = 200) => {
      const bytes = Buffer.from(html, 'utf8');
      res.writeHead(status, {
        'content-type': contentType,
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'self'; object-src 'none'; connect-src 'none'; base-uri 'self'",
      });
      res.end(bytes);
    },
    sendJson: (data, status = 200) => {
      const bytes = Buffer.from(JSON.stringify(data), 'utf8');
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': bytes.length,
        'cache-control': 'no-store',
      });
      res.end(bytes);
    },
    notOpen,
    describeType,
  };
  for (const aiHandler of AI_ROUTE_HANDLERS) {
    if (await aiHandler(aiRouteContext)) {
      return;
    }
  }

  const preview = /^\/api\/preview\/([^/]+)(?:\/(.*))?$/u.exec(pathname);
  if (preview !== null) {
    if (method !== 'GET') {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await servePreview(res, deps, preview[1] ?? '', preview[2] ?? '');
    return;
  }

  // GET /api/blocks/thumb/:familyId/:blockId/:version（ADR-0099 / D-300）：只读双底色缩略图
  const blockThumbMatch = /^\/api\/blocks\/thumb\/([^/]+)\/([^/]+)\/([^/]+)$/u.exec(pathname);
  if (blockThumbMatch !== null) {
    await respondRead(res, method, pathname, async () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let familyId: string;
      let blockId: string;
      let version: string;
      try {
        familyId = decodeURIComponent(blockThumbMatch[1] ?? '');
        blockId = decodeURIComponent(blockThumbMatch[2] ?? '');
        version = decodeURIComponent(blockThumbMatch[3] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const result = await readBlockThumb({
        familyId,
        blockId,
        version,
        variant: url.searchParams.get('variant'),
        tone: url.searchParams.get('tone'),
        origin: url.searchParams.get('origin'),
        productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
        projectRoot: deps.service.root,
      });
      if (!result.ok) {
        sendEnvelope(res, result.failure, result.status);
        return;
      }
      const value = result.value;
      const ifNoneMatch = req.headers['if-none-match'];
      if (
        value.etag !== undefined &&
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').some((tag) => tag.trim() === value.etag)
      ) {
        sendNotModified(res, value.cacheControl, value.etag);
        return;
      }
      sendBinary(res, value);
    });
    return;
  }

  // GET /api/blocks/preview/:familyId/:blockId/:version（ADR-0099 / D-300）：单块实时预览 HTML
  const blockPreviewMatch = /^\/api\/blocks\/preview\/([^/]+)\/([^/]+)\/([^/]+)$/u.exec(pathname);
  if (blockPreviewMatch !== null) {
    await respondRead(res, method, pathname, async () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let familyId: string;
      let blockId: string;
      let version: string;
      try {
        familyId = decodeURIComponent(blockPreviewMatch[1] ?? '');
        blockId = decodeURIComponent(blockPreviewMatch[2] ?? '');
        version = decodeURIComponent(blockPreviewMatch[3] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const assetStore = deps.blockPreviewAssets ?? fallbackBlockPreviewAssets;
      const result = await renderSingleBlockPreview({
        familyId,
        blockId,
        version,
        variant: url.searchParams.get('variant'),
        tone: url.searchParams.get('tone'),
        locale: url.searchParams.get('locale'),
        buttonKit: url.searchParams.get('buttonKit'),
        origin: url.searchParams.get('origin'),
        source: url.searchParams.get('source'),
        productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
        runtimeVendorRoots: deps.service.runtimeVendorRoots,
        projectRoot: deps.service.root,
        assetStore,
        appVersion: deps.service.appVersion,
      });
      if (!result.ok) {
        sendEnvelope(res, result.failure, result.status);
        return;
      }
      const bytes = Buffer.from(result.html, 'utf8');
      res.writeHead(200, {
        'content-type': result.contentType,
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "frame-ancestors 'self'; object-src 'none'; connect-src 'none'",
      });
      res.end(bytes);
    });
    return;
  }

  // GET /api/blocks/preview-composition/:familyId/:compositionId（ADR-0107 / D-308）：组合多块实时预览 HTML
  const compositionPreviewMatch = /^\/api\/blocks\/preview-composition\/([^/]+)\/([^/]+)$/u.exec(
    pathname,
  );
  if (compositionPreviewMatch !== null) {
    await respondRead(res, method, pathname, async () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let familyId: string;
      let compositionId: string;
      try {
        familyId = decodeURIComponent(compositionPreviewMatch[1] ?? '');
        compositionId = decodeURIComponent(compositionPreviewMatch[2] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const assetStore = deps.blockPreviewAssets ?? fallbackBlockPreviewAssets;
      const result = await renderCompositionPreview({
        familyId,
        compositionId,
        tone: url.searchParams.get('tone'),
        locale: url.searchParams.get('locale'),
        buttonKit: url.searchParams.get('buttonKit'),
        source: url.searchParams.get('source'),
        productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
        runtimeVendorRoots: deps.service.runtimeVendorRoots,
        projectRoot: deps.service.root,
        assetStore,
        appVersion: deps.service.appVersion,
      });
      if (!result.ok) {
        sendEnvelope(res, result.failure, result.status);
        return;
      }
      const bytes = Buffer.from(result.html, 'utf8');
      res.writeHead(200, {
        'content-type': result.contentType,
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "frame-ancestors 'self'; object-src 'none'; connect-src 'none'",
      });
      res.end(bytes);
    });
    return;
  }

  // GET /api/blocks/preview-starter/:templateId（ADR-0107 / D-308）：整站起手模板首页实时预览 HTML
  const starterPreviewMatch = /^\/api\/blocks\/preview-starter\/([^/]+)$/u.exec(pathname);
  if (starterPreviewMatch !== null) {
    await respondRead(res, method, pathname, async () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let templateId: string;
      try {
        templateId = decodeURIComponent(starterPreviewMatch[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const assetStore = deps.blockPreviewAssets ?? fallbackBlockPreviewAssets;
      const result = await renderStarterPreview({
        templateId,
        tone: url.searchParams.get('tone'),
        locale: url.searchParams.get('locale'),
        source: url.searchParams.get('source'),
        productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
        runtimeVendorRoots: deps.service.runtimeVendorRoots,
        projectRoot: deps.service.root,
        assetStore,
        appVersion: deps.service.appVersion,
      });
      if (!result.ok) {
        sendEnvelope(res, result.failure, result.status);
        return;
      }
      const bytes = Buffer.from(result.html, 'utf8');
      res.writeHead(200, {
        'content-type': result.contentType,
        'content-length': bytes.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "frame-ancestors 'self'; object-src 'none'; connect-src 'none'",
      });
      res.end(bytes);
    });
    return;
  }

  // GET /api/blocks/preview-asset/:hash（ADR-0099 / D-300）：单块预览静态子资源只读通道
  const blockPreviewAssetMatch = /^\/api\/blocks\/preview-asset\/([^/]+)$/u.exec(pathname);
  if (blockPreviewAssetMatch !== null) {
    await respondRead(res, method, pathname, () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let hash: string;
      try {
        hash = decodeURIComponent(blockPreviewAssetMatch[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const assetStore = deps.blockPreviewAssets ?? fallbackBlockPreviewAssets;
      const result = readBlockPreviewAsset(assetStore, hash);
      if (!result.ok) {
        sendEnvelope(res, result.failure, result.status);
        return;
      }
      const value = result.value;
      const ifNoneMatch = req.headers['if-none-match'];
      if (
        value.etag !== undefined &&
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').some((tag) => tag.trim() === value.etag)
      ) {
        sendNotModified(res, value.cacheControl, value.etag);
        return;
      }
      sendBinary(res, value);
    });
    return;
  }

  // GET /api/asset/:id/image?width=（studio-http.md §3，B1 前置 P2）：只读、只认 id；
  // 派生档缺省回退到不大于请求宽度的最大档，再缺回原件。
  const assetImage = /^\/api\/asset\/([^/]+)\/image$/u.exec(pathname);
  if (assetImage !== null) {
    await respondRead(res, method, pathname, async () => {
      const root = deps.service.root;
      if (root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(assetImage[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const rawWidth = url.searchParams.get('width');
      let width: ImageWidth = 480;
      if (rawWidth !== null) {
        const parsed = Number(rawWidth);
        if (!Number.isInteger(parsed) || !isImageWidth(parsed)) {
          sendEnvelope(res, usageFailure('width', '480 | 960 | 1440 | 2160', rawWidth));
          return;
        }
        width = parsed;
      }
      const result = await readAssetImage(root, id, width);
      if (!result.ok) {
        sendEnvelope(res, result);
        return;
      }
      const value = result.value;
      const ifNoneMatch = req.headers['if-none-match'];
      if (
        value.etag !== undefined &&
        typeof ifNoneMatch === 'string' &&
        ifNoneMatch.split(',').some((tag) => tag.trim() === value.etag)
      ) {
        sendNotModified(res, value.cacheControl, value.etag);
        return;
      }
      sendBinary(res, value);
    });
    return;
  }

  // GET /api/import/thumb/:sha（studio-http.md §3）：只认本次扫描会话出现过的 sha，
  // 不接受任何路径参数；支持可选 ?width=128|480|960|1440（P3-05），渲染与 LRU 在 media.ts。
  const importThumb = /^\/api\/import\/thumb\/([^/]+)$/u.exec(pathname);
  if (importThumb !== null) {
    await respondRead(res, method, pathname, async () => {
      let sha: string;
      try {
        sha = decodeURIComponent(importThumb[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const rawWidth = url.searchParams.get('width');
      let thumbWidth: ImportThumbWidth = 128;
      if (rawWidth !== null) {
        const parsed = Number(rawWidth);
        if (!Number.isInteger(parsed) || !isImportThumbWidth(parsed)) {
          sendEnvelope(res, usageFailure('width', '128 | 480 | 960 | 1440', rawWidth));
          return;
        }
        thumbWidth = parsed;
      }
      const result = await readImportThumb(deps.media, sha, thumbWidth);
      if (!result.ok) {
        sendEnvelope(res, result);
        return;
      }
      sendBinary(res, result.value);
    });
    return;
  }

  // GET /api/tasks/:taskId（P2-17：SSE 断线重连后的构建/发布/同步任务状态查询）
  const taskStatusMatch = /^\/api\/tasks\/([^/]+)$/u.exec(pathname);
  if (taskStatusMatch !== null) {
    await respondRead(res, method, pathname, () => {
      if (hasEncodedTraversal(rawPathname)) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let taskId: string;
      try {
        taskId = decodeURIComponent(taskStatusMatch[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const status = deps.service.taskRunner.getTaskStatus(taskId);
      if (status === null) {
        sendEnvelope(res, {
          ok: false,
          errorKind: 'precondition',
          precondition: { reason: 'not-found', path: taskId },
        });
        return;
      }
      sendEnvelope(res, { ok: true, value: status });
    });
    return;
  }

  // GET /api/deploy/status/:taskId（第 2 期一键同步上线任务结果查询）
  const deployStatusMatch = /^\/api\/deploy\/status\/([^/]+)$/u.exec(pathname);
  if (deployStatusMatch !== null) {
    await respondRead(res, method, pathname, () => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let taskId: string;
      try {
        taskId = decodeURIComponent(deployStatusMatch[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const registry = deps.deployTaskRegistry ?? fallbackDeployTasks;
      sendEnvelope(res, readDeployTaskStatusForStudio(registry, taskId));
    });
    return;
  }

  // GET /api/content/work/:id 与 GET /api/content/page/:id、GET /api/content/asset/:id：
  // 带路径参数，与预览同款用正则匹配（switch 只认整段）。
  const contentWork = /^\/api\/content\/work\/([^/]+)$/u.exec(pathname);
  if (contentWork !== null) {
    await respondRead(res, method, pathname, async () => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(contentWork[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      sendEnvelope(res, await readWorkContent(deps.service.root, id));
    });
    return;
  }

  const contentPage = /^\/api\/content\/page\/([^/]+)$/u.exec(pathname);
  if (contentPage !== null) {
    await respondRead(res, method, pathname, async () => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(contentPage[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const includeFallbackDigests = url.searchParams.get('includeFallbackDigests');
      const skipFallbackDigests =
        includeFallbackDigests === '0' || includeFallbackDigests === 'false';
      sendEnvelope(
        res,
        await readPageContent(deps.service.root, id, {
          toolVersion: deps.service.appVersion,
          ...(skipFallbackDigests ? { skipFallbackDigests: true } : {}),
          ...(deps.service.productionStyleFamilyRoots.length === 0
            ? {}
            : { productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots }),
        }),
      );
    });
    return;
  }

  const pageFallbackDigests = /^\/api\/content\/page\/([^/]+)\/fallback-digests$/u.exec(pathname);
  if (pageFallbackDigests !== null) {
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageFallbackDigests[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      if (!/^[\dA-Za-z]+$/u.test(id)) {
        sendEnvelope(res, usageFailure('id', 'ULID', id));
        return;
      }
      let layout: unknown;
      let locale: string | undefined;
      if (body !== undefined) {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        for (const key of Object.keys(body)) {
          if (key !== 'layout' && key !== 'locale') {
            sendEnvelope(
              res,
              usageFailure('body', '{ layout?: PageLayout, locale?: string }', key),
            );
            return;
          }
        }
        if ('layout' in body) {
          layout = body['layout'];
        }
        if ('locale' in body && body['locale'] !== undefined) {
          if (typeof body['locale'] !== 'string') {
            sendEnvelope(
              res,
              usageFailure('locale', 'string | undefined', describeType(body['locale'])),
            );
            return;
          }
          locale = body['locale'];
        }
      }
      sendEnvelope(
        res,
        await readPageFallbackDigests(
          deps.service.root,
          id,
          {
            ...(layout === undefined ? {} : { layout }),
            ...(locale === undefined ? {} : { locale }),
          },
          {
            toolVersion: deps.service.appVersion,
            ...(deps.service.productionStyleFamilyRoots.length === 0
              ? {}
              : { productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots }),
          },
        ),
      );
    });
    return;
  }

  const contentAsset = /^\/api\/content\/asset\/([^/]+)$/u.exec(pathname);
  if (contentAsset !== null) {
    await respondRead(res, method, pathname, async () => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(contentAsset[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      sendEnvelope(res, await readAssetDetail(deps.service.root, id));
    });
    return;
  }

  // POST /api/content/work/:id/address（W-06 / studio-http.md §3）：按语言改作品地址（单段 slug）。
  const contentWorkAddress = /^\/api\/content\/work\/([^/]+)\/address$/u.exec(pathname);
  if (contentWorkAddress !== null) {
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'locale' && key !== 'address');
      if (extraKeys.length > 0) {
        sendEnvelope(res, usageFailure(extraKeys[0]!, 'locale | address', 'unexpected-field'));
        return;
      }
      const locale = body['locale'];
      if (typeof locale !== 'string') {
        sendEnvelope(res, usageFailure('locale', 'string', describeType(locale)));
        return;
      }
      const address = body['address'];
      if (typeof address !== 'string') {
        sendEnvelope(res, usageFailure('address', 'string', describeType(address)));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(contentWorkAddress[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      sendEnvelope(
        res,
        await updateWorkAddress(
          deps.service.root,
          id,
          { locale, address },
          deps.service.importDeps,
        ),
      );
    });
    return;
  }

  // POST /api/content/work/:id/delete（studio-http.md §3）：严格 { confirm: true } + 编码穿越校验 + SSE/修订号同步。
  const contentWorkDelete = /^\/api\/content\/work\/([^/]+)\/delete$/u.exec(pathname);
  if (contentWorkDelete !== null) {
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      const confirm = isRecord(body) ? body['confirm'] : undefined;
      if (!isRecord(body) || confirm !== true) {
        sendEnvelope(
          res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? describeType(confirm) : describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(contentWorkDelete[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let commitId: string | null = null;
      const result = await deleteWork(deps.service.root, id, deps.service.importDeps, {
        onCommitted: (sha) => {
          commitId = sha;
        },
      });
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'work.deleted',
          id: result.value.id,
          path: `content/works/${result.value.id}.md`,
          ...(commitId !== null ? { commit: commitId } : {}),
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/collection/:id/delete（studio-http.md §3）：严格 { confirm: true } + 编码穿越校验 + SSE/修订号同步。
  const collectionDelete = /^\/api\/content\/collection\/([^/]+)\/delete$/u.exec(pathname);
  if (collectionDelete !== null) {
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      const confirm = isRecord(body) ? body['confirm'] : undefined;
      if (!isRecord(body) || confirm !== true) {
        sendEnvelope(
          res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? describeType(confirm) : describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(collectionDelete[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let commitId: string | null = null;
      const result = await deleteCollection(deps.service.root, id, deps.service.importDeps, {
        onCommitted: (sha) => {
          commitId = sha;
        },
      });
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'collection.deleted',
          id: result.value.id,
          path: 'content/collections.json',
          ...(commitId !== null ? { commit: commitId } : {}),
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/page/:id/delete（studio-http.md §3，ADR-0043 / D-182）：
  // 严格 { confirm: true } + 编码穿越校验 + Git 隔离提交 + 修订号/SSE 同步。
  const pageDelete = /^\/api\/content\/page\/([^/]+)\/delete$/u.exec(pathname);
  if (pageDelete !== null) {
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      const confirm = isRecord(body) ? body['confirm'] : undefined;
      if (!isRecord(body) || confirm !== true) {
        sendEnvelope(
          res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? describeType(confirm) : describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageDelete[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      let commitId: string | null = null;
      const result = await deletePage(deps.service.root, id, deps.service.importDeps, {
        onCommitted: (sha) => {
          commitId = sha;
        },
      });
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'page.deleted',
          id: result.value.id,
          path: `content/pages/${result.value.id}.md`,
          ...(commitId !== null ? { commit: commitId } : {}),
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/page/:id/set-home（studio-http.md §3，ADR-0086 / D-242）：
  // 普通页接任首页（kind 互换 + 入口语言地址换绑）；严格 { confirm: true }，不接受其他键。
  const pageSetHome = /^\/api\/content\/page\/([^/]+)\/set-home$/u.exec(pathname);
  if (pageSetHome !== null) {
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      const confirm = isRecord(body) ? body['confirm'] : undefined;
      if (!isRecord(body) || confirm !== true) {
        sendEnvelope(
          res,
          usageFailure(
            'confirm',
            'true',
            isRecord(body) ? describeType(confirm) : describeType(body),
          ),
        );
        return;
      }
      const extraKeys = Object.keys(body).filter((key) => key !== 'confirm');
      if (extraKeys.length > 0) {
        sendEnvelope(res, usageFailure(extraKeys[0]!, 'confirm', 'unexpected-field'));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageSetHome[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const result = await setHomePage(deps.service.root, id, deps.service.importDeps);
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'page.home_set',
          id: result.value.id,
          path: `content/pages/${result.value.id}.md`,
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/page/:id/duplicate（studio-http.md §3，ADR-0056 / D-195）：
  // body 可省略、不接受任何参数（与 /api/export 同款纪律）；拒绝面与载荷在服务层。
  const pageDuplicate = /^\/api\/content\/page\/([^/]+)\/duplicate$/u.exec(pathname);
  if (pageDuplicate !== null) {
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
        sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageDuplicate[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const result = await duplicatePage(deps.service.root, id, deps.service.importDeps);
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'page.duplicated',
          id: result.value.id,
          path: `content/pages/${result.value.id}.md`,
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/page/:id/structure（studio-http.md §3，ADR-0056 / D-195，12-B S7）：
  // 改父级 / 同级排序。契约要求「至少一键；出现未知键给 usage」——键集在这里把关，
  // 业务约束（invalid-parent / parent-cycle / I-07 子树前缀）在服务层。
  const pageStructure = /^\/api\/content\/page\/([^/]+)\/structure$/u.exec(pathname);
  if (pageStructure !== null) {
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
        return;
      }
      const keys = Object.keys(body);
      const known = keys.filter((key) => key === 'parentId' || key === 'order');
      if (keys.length === 0 || known.length !== keys.length) {
        sendEnvelope(
          res,
          usageFailure(
            'body',
            '{ parentId?: string | null, order?: number }（至少一键、无未知键）',
            describeType(body),
          ),
        );
        return;
      }
      const parentId = body['parentId'];
      if (parentId !== undefined && parentId !== null && typeof parentId !== 'string') {
        sendEnvelope(
          res,
          usageFailure('parentId', 'string | null | undefined', describeType(parentId)),
        );
        return;
      }
      const order = body['order'];
      if (order !== undefined && typeof order !== 'number') {
        sendEnvelope(res, usageFailure('order', 'number | undefined', describeType(order)));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageStructure[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const result = await updatePageStructure(
        deps.service.root,
        id,
        {
          ...(parentId === undefined ? {} : { parentId }),
          ...(order === undefined ? {} : { order }),
        },
        deps.service.importDeps,
      );
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'page.restructured',
          id: result.value.id,
          path: `content/pages/${result.value.id}.md`,
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // POST /api/content/page/:id/address（studio-http.md §3，ADR-0056 / D-195，12-B S7）：
  // 按语言改地址。locale / address 必填在路由层把关；同语言占用与 I-07 两向在服务层。
  const pageAddress = /^\/api\/content\/page\/([^/]+)\/address$/u.exec(pathname);
  if (pageAddress !== null) {
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      if (!isRecord(body)) {
        sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
        return;
      }
      const locale = body['locale'];
      if (typeof locale !== 'string') {
        sendEnvelope(res, usageFailure('locale', 'string', describeType(locale)));
        return;
      }
      const address = body['address'];
      if (typeof address !== 'string') {
        sendEnvelope(res, usageFailure('address', 'string', describeType(address)));
        return;
      }
      let id: string;
      try {
        id = decodeURIComponent(pageAddress[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      const result = await updatePageAddress(
        deps.service.root,
        id,
        { locale, address },
        deps.service.importDeps,
      );
      if (result.ok) {
        deps.service.bumpRevision();
        deps.hub.broadcast({
          type: 'state.changed',
          reason: 'page.address_updated',
          id: result.value.id,
          path: 'project.json',
        });
      }
      sendEnvelope(res, result);
    });
    return;
  }

  // PUT /api/upload/:uploadId/chunk/:index（ADR-0097 / §6.2）：独立四重 CSRF 守卫 + 流式写盘
  const uploadChunk = /^\/api\/upload\/([^/]+)\/chunk\/([^/]+)$/u.exec(pathname);
  if (uploadChunk !== null) {
    if (runtimeMode !== 'server' || deps.uploadManager === undefined) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    const uploadManager = deps.uploadManager;
    await respondBinaryChunkWrite(res, req, method, deps, async () => {
      const root = deps.service.root;
      if (root === null) {
        const drained = discardRequestBodyBounded(req, MAX_DISCARD_BYTES);
        sendEnvelopeWithHeaders(res, notOpen(), 200, drained ? {} : { connection: 'close' });
        return;
      }
      let uploadId: string;
      let chunkIndex: string;
      try {
        uploadId = decodeURIComponent(uploadChunk[1] ?? '');
        chunkIndex = decodeURIComponent(uploadChunk[2] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
        return;
      }
      const outcome = await uploadManager.writeChunk(root, uploadId, chunkIndex, req);
      if (outcome.kind === 'transport') {
        sendTransportFailure(
          res,
          outcome.closeConnection === true
            ? {
                ...outcome.failure,
                headers: { ...(outcome.failure.headers ?? {}), connection: 'close' },
              }
            : outcome.failure,
        );
        return;
      }
      if (outcome.kind === 'envelope') {
        if (outcome.closeConnection === true) {
          sendEnvelopeWithHeaders(res, outcome.envelope, 200, { connection: 'close' });
        } else {
          sendEnvelope(res, outcome.envelope);
        }
        return;
      }
      sendEnvelope(res, { ok: true, value: outcome.value });
    });
    return;
  }

  // POST /api/upload/:uploadId/commit（ADR-0097 / §6.2）：校验分片 + 真解码 + 入库 + 清理临时目录
  const uploadCommit = /^\/api\/upload\/([^/]+)\/commit$/u.exec(pathname);
  if (uploadCommit !== null) {
    if (runtimeMode !== 'server' || deps.uploadManager === undefined) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    const uploadManager = deps.uploadManager;
    await respondWrite(res, req, method, pathname, async (body) => {
      if (deps.service.root === null) {
        sendEnvelope(res, notOpen());
        return;
      }
      let uploadId: string;
      try {
        uploadId = decodeURIComponent(uploadCommit[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      sendEnvelope(
        res,
        await uploadManager.commitUpload(
          deps.service.root,
          uploadId,
          body,
          deps.service.importDeps,
          deps.service.backgroundDerivation,
          deps.variantCompletion,
        ),
      );
    });
    return;
  }

  // DELETE /api/upload/:uploadId（V-24：取消分片上传会话并安全清理临时目录）
  const uploadCancel = /^\/api\/upload\/([^/]+)$/u.exec(pathname);
  if (uploadCancel !== null && uploadCancel[1] !== 'init') {
    if (runtimeMode !== 'server' || deps.uploadManager === undefined) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    if (method !== 'DELETE') {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    if (deps.service.root === null) {
      sendEnvelope(res, notOpen());
      return;
    }
    let uploadId: string;
    try {
      uploadId = decodeURIComponent(uploadCancel[1] ?? '');
    } catch {
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
      return;
    }
    sendEnvelope(res, await deps.uploadManager.cancelUpload(deps.service.root, uploadId));
    return;
  }

  // DELETE /api/backup/restore/:restoreId（取消分片恢复会话并立即释放共享配额）
  const restoreCancel = /^\/api\/backup\/restore\/([^/]+)$/u.exec(pathname);
  if (restoreCancel !== null && restoreCancel[1] !== 'init') {
    if (
      runtimeMode !== 'server' ||
      deps.backupRestoreManager === undefined ||
      deps.pinnedProjectRoot === undefined
    ) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    if (method !== 'DELETE') {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    if (hasEncodedTraversal(rawPathname)) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    let restoreId: string;
    try {
      restoreId = decodeURIComponent(restoreCancel[1] ?? '');
    } catch {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    sendEnvelope(
      res,
      await deps.backupRestoreManager.cancelRestore(deps.pinnedProjectRoot, restoreId),
    );
    return;
  }

  // PUT /api/backup/restore/:restoreId/chunk/:index（四重 CSRF 守卫 + 流式写盘）
  const restoreChunk = /^\/api\/backup\/restore\/([^/]+)\/chunk\/([^/]+)$/u.exec(pathname);
  if (restoreChunk !== null) {
    if (
      runtimeMode !== 'server' ||
      deps.backupRestoreManager === undefined ||
      deps.pinnedProjectRoot === undefined
    ) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    const restoreManager = deps.backupRestoreManager;
    const targetRoot = deps.pinnedProjectRoot;
    await respondBinaryChunkWrite(res, req, method, deps, async () => {
      let restoreId: string;
      let chunkIndex: string;
      try {
        restoreId = decodeURIComponent(restoreChunk[1] ?? '');
        chunkIndex = decodeURIComponent(restoreChunk[2] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
        return;
      }
      const outcome = await restoreManager.writeChunk(targetRoot, restoreId, chunkIndex, req);
      if (outcome.kind === 'transport') {
        sendTransportFailure(
          res,
          outcome.closeConnection === true
            ? {
                ...outcome.failure,
                headers: { ...(outcome.failure.headers ?? {}), connection: 'close' },
              }
            : outcome.failure,
        );
        return;
      }
      if (outcome.kind === 'envelope') {
        if (outcome.closeConnection === true) {
          sendEnvelopeWithHeaders(res, outcome.envelope, 200, { connection: 'close' });
        } else {
          sendEnvelope(res, outcome.envelope);
        }
        return;
      }
      sendEnvelope(res, { ok: true, value: outcome.value });
    });
    return;
  }

  // POST /api/backup/restore/:restoreId/commit
  const restoreCommit = /^\/api\/backup\/restore\/([^/]+)\/commit$/u.exec(pathname);
  if (restoreCommit !== null) {
    if (
      runtimeMode !== 'server' ||
      deps.backupRestoreManager === undefined ||
      deps.pinnedProjectRoot === undefined ||
      deps.lifecycleMutex === undefined
    ) {
      sendTransportFailure(res, notFound(`${method} ${pathname}`), req);
      return;
    }
    const restoreManager = deps.backupRestoreManager;
    const targetRoot = deps.pinnedProjectRoot;
    const lifecycleMutex = deps.lifecycleMutex;
    await respondWrite(res, req, method, pathname, async (body) => {
      let restoreId: string;
      try {
        restoreId = decodeURIComponent(restoreCommit[1] ?? '');
      } catch {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      sendEnvelope(
        res,
        await restoreManager.commitRestore({
          root: targetRoot,
          restoreId,
          body,
          service: deps.service,
          hub: deps.hub,
          mutex: lifecycleMutex,
          ...(deps.variantCompletion === undefined
            ? {}
            : { variantCompletion: deps.variantCompletion }),
        }),
      );
    });
    return;
  }

  switch (pathname) {
    case '/api/auth/status':
      await respondRead(res, method, pathname, async () => {
        if (authMode === 'server-session' && deps.serverAuth !== undefined) {
          const authStatus = await deps.serverAuth.getStatus(
            req,
            runtimeMode,
            runtimeMode === 'server' ? deps.service.root !== null : undefined,
          );
          const projectCorrupt =
            runtimeMode === 'server' &&
            deps.service.root === null &&
            deps.pinnedProjectRoot !== undefined &&
            (await isProjectRoot(deps.pinnedProjectRoot));
          sendEnvelope(res, {
            ok: true,
            value: projectCorrupt ? { ...authStatus, projectCorrupt: true } : authStatus,
          });
          return;
        }
        sendEnvelope(res, {
          ok: true,
          value: {
            runtimeMode,
            authMode,
            initialized: true,
            authenticated: true,
            setupCodeRequired: false,
          },
        });
      });
      return;
    case '/api/auth/setup':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (authMode !== 'server-session' || deps.serverAuth === undefined) {
          sendEnvelope(res, preconditionFailure('invalid-state'));
          return;
        }
        const targetRoot = deps.pinnedProjectRoot;
        const lifecycleMutex = deps.lifecycleMutex;
        const beforeCommit =
          runtimeMode === 'server' && targetRoot !== undefined && lifecycleMutex !== undefined
            ? async (
                siteInit: unknown,
                writeAuth: () => Promise<void>,
              ): Promise<AuthActionResponse | null> => {
                const initResult = await initServerProject({
                  root: targetRoot,
                  input: siteInit,
                  service: deps.service,
                  hub: deps.hub,
                  mutex: lifecycleMutex,
                  beforeMove: writeAuth,
                });
                if (initResult.ok) {
                  return null;
                }
                return { status: 200, envelope: initResult };
              }
            : undefined;
        sendAuthActionResponse(
          res,
          await deps.serverAuth.setup(
            req,
            body,
            beforeCommit === undefined ? undefined : { beforeCommit },
          ),
        );
      });
      return;
    case '/api/auth/login':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (authMode !== 'server-session' || deps.serverAuth === undefined) {
          sendEnvelope(res, preconditionFailure('invalid-state'));
          return;
        }
        sendAuthActionResponse(res, await deps.serverAuth.login(req, body));
      });
      return;
    case '/api/auth/logout':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (authMode !== 'server-session' || deps.serverAuth === undefined) {
          sendEnvelope(res, preconditionFailure('invalid-state'));
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendAuthActionResponse(res, await deps.serverAuth.logout(req));
      });
      return;
    case '/api/auth/change-password':
      if (
        runtimeMode !== 'server' ||
        authMode !== 'server-session' ||
        deps.serverAuth === undefined
      ) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      await respondWrite(res, req, method, pathname, async (body) => {
        sendAuthActionResponse(res, await deps.serverAuth!.changePassword(req, body));
      });
      return;
    case '/api/upload/init':
      if (runtimeMode !== 'server' || deps.uploadManager === undefined) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      {
        const uploadManager = deps.uploadManager;
        await respondWrite(res, req, method, pathname, async (body) => {
          if (deps.service.root === null) {
            sendEnvelope(res, notOpen());
            return;
          }
          sendEnvelope(res, await uploadManager.initUpload(deps.service.root, body));
        });
      }
      return;
    case '/api/publish/rollback':
      if (runtimeMode !== 'server') {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        let targetPublishId: string | undefined;
        if (body !== undefined) {
          if (!isRecord(body)) {
            sendEnvelope(
              res,
              usageFailure('body', '{ targetPublishId?: string }', describeType(body)),
            );
            return;
          }
          for (const key of Object.keys(body)) {
            if (key !== 'targetPublishId') {
              sendEnvelope(res, usageFailure('body', '{ targetPublishId?: string }', key));
              return;
            }
          }
          const rawTarget = body['targetPublishId'];
          if (rawTarget !== undefined && typeof rawTarget !== 'string') {
            sendEnvelope(
              res,
              usageFailure('targetPublishId', 'string | undefined', describeType(rawTarget)),
            );
            return;
          }
          targetPublishId = rawTarget;
        }
        sendEnvelope(
          res,
          await deps.service.runWithPublishRollbackGuard(() =>
            rollbackWebRelease({
              webRoot: deps.webRoot!,
              ...(targetPublishId === undefined ? {} : { targetPublishId }),
              now: deps.service.importDeps.now,
              linkAdapter: deps.releaseLinkAdapter ?? createPosixReleaseLinkAdapter(),
            }),
          ),
        );
      });
      return;
    case '/api/backup/archive':
      await respondWrite(res, req, method, pathname, async (body) => {
        await streamProjectBackupArchive(res, deps.service.root, body, {
          appVersion: deps.service.appVersion,
          now: deps.service.importDeps.now,
        });
      });
      return;
    case '/api/server/init-site':
      if (
        runtimeMode !== 'server' ||
        deps.pinnedProjectRoot === undefined ||
        deps.lifecycleMutex === undefined
      ) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      {
        const targetRoot = deps.pinnedProjectRoot;
        const lifecycleMutex = deps.lifecycleMutex;
        await respondWrite(res, req, method, pathname, async (body) => {
          sendEnvelope(
            res,
            await initServerProject({
              root: targetRoot,
              input: body,
              service: deps.service,
              hub: deps.hub,
              mutex: lifecycleMutex,
            }),
          );
        });
      }
      return;
    case '/api/backup/restore/init':
      if (
        runtimeMode !== 'server' ||
        deps.backupRestoreManager === undefined ||
        deps.pinnedProjectRoot === undefined
      ) {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      {
        const restoreManager = deps.backupRestoreManager;
        const targetRoot = deps.pinnedProjectRoot;
        await respondWrite(res, req, method, pathname, async (body) => {
          sendEnvelope(
            res,
            await restoreManager.initRestore({
              root: targetRoot,
              hasProject: deps.service.root !== null || (await isProjectRoot(targetRoot)),
              runningTaskKind: deps.service.runningTaskKind,
              body,
            }),
          );
        });
      }
      return;
    case '/api/health':
      await respondRead(res, method, pathname, async () => {
        sendEnvelope(res, {
          ok: true,
          value: await buildHealthPayload(deps),
        });
      });
      return;
    case '/api/open':
      await respondWrite(res, req, method, pathname, async (body) => {
        const root = isRecord(body) ? body['root'] : undefined;
        if (typeof root !== 'string' || root.length === 0) {
          sendEnvelope(res, usageFailure('root', 'string', describeType(root)));
          return;
        }
        await deps.variantCompletion?.cancelAndWait();
        const opened = await deps.service.open(root);
        if (opened.ok && deps.service.root !== null) {
          deps.media.clear();
          (deps.blockPreviewAssets ?? fallbackBlockPreviewAssets).clear();
          await deps.onProjectOpened?.(deps.service.root);
        }
        sendEnvelope(res, opened);
      });
      return;
    case '/api/state':
      await respondRead(res, method, pathname, async () => {
        sendEnvelope(res, await deps.service.state());
      });
      return;
    case '/api/library':
      // 素材库聚合（studio-http.md §3）：query 可选——kind 只认 image|video，
      // q 任意字符串（服务端按标题与文件名过滤，与界面 library-filter 同口径）。
      await respondRead(res, method, pathname, async () => {
        const kind = url.searchParams.get('kind');
        if (kind !== null && kind !== 'image' && kind !== 'video') {
          sendEnvelope(res, usageFailure('kind', 'image | video | （省略）', kind));
          return;
        }
        const q = url.searchParams.get('q') ?? undefined;
        sendEnvelope(
          res,
          await readLibrary(deps.service.root, {
            ...(kind === null ? {} : { kind }),
            ...(q === undefined ? {} : { q }),
          }),
        );
      });
      return;
    case '/api/timeline':
      // 只读时间线（本轮 S6）：GET 专用、无参数——query 一律不读，上限在服务层写死。
      await respondRead(res, method, pathname, async () => {
        sendEnvelope(res, await deps.service.timeline());
      });
      return;
    case '/api/save':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const kind = body['kind'];
        const id = body['id'];
        const patch = body['patch'];
        if (
          kind !== 'page' &&
          kind !== 'work' &&
          kind !== 'collection' &&
          kind !== 'project' &&
          kind !== 'asset'
        ) {
          sendEnvelope(
            res,
            usageFailure('kind', 'page | work | collection | project | asset', describeType(kind)),
          );
          return;
        }
        if (typeof id !== 'string') {
          sendEnvelope(res, usageFailure('id', 'string', describeType(id)));
          return;
        }
        if (!isRecord(patch)) {
          sendEnvelope(res, usageFailure('patch', 'object', describeType(patch)));
          return;
        }
        sendEnvelope(res, await deps.service.save({ kind, id, patch }));
      });
      return;
    case '/api/check':
      await respondWrite(res, req, method, pathname, async (body) => {
        const level = isRecord(body) ? body['level'] : undefined;
        if (level !== 'save' && level !== 'publish') {
          sendEnvelope(res, usageFailure('level', '"save" | "publish"', describeType(level)));
          return;
        }
        sendEnvelope(res, await deps.service.check(level));
      });
      return;
    case '/api/build':
      await respondWrite(res, req, method, pathname, async (body) => {
        const allowPartial = isRecord(body) ? body['allowPartial'] : undefined;
        if (allowPartial !== undefined && typeof allowPartial !== 'boolean') {
          sendEnvelope(
            res,
            usageFailure('allowPartial', 'boolean | undefined', describeType(allowPartial)),
          );
          return;
        }
        const envelope = await deps.service.startBuild(allowPartial === true);
        // 接受 = 202 + taskId（studio-http.md §3 唯一的非 200 业务响应）；拒绝仍是 200。
        sendEnvelope(res, envelope, envelope.ok ? 202 : 200);
      });
      return;
    case '/api/publish':
      // 发布（studio-http.md §3）：body 可省略且**不接受参数**——发布语义（强制重建、
      // 排除留档）由内核参数面定义，本路由不透传；传了参数就按 usage 拒收，不留假开关。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        const envelope = await deps.service.startPublish();
        sendEnvelope(res, envelope, envelope.ok ? 202 : 200);
      });
      return;
    case '/api/export':
      // 导出 zip（studio-http.md §3，ADR-0050）：同步直回——zip 只读打包 dist/（秒级），
      // 不进 runner、不发 SSE、不取 .lock；输出路径由服务端算（exports/site-<本地时间戳>.zip，
      // 重名加序号不覆盖），把绝对路径传 runExport。body 与 /api/publish 同款纪律：
      // 可省略、不接受任何参数，传了就 usage 拒收。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendEnvelope(
          res,
          await exportSiteZip(deps.service.root, {
            appVersion: deps.service.appVersion,
            now: deps.service.importDeps.now,
            newId: deps.service.importDeps.newId,
            // v2 导出的新鲜度复核经 loadBlockSource 装载受控族：与 CLI 同输入
            //（ADR-0085 / D-240；systemDeps 的环境变量装配是兜底，显式透传保确定性）。
            ...(deps.service.productionStyleFamilyRoots.length === 0
              ? {}
              : {
                  productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
                }),
            ...(deps.service.runtimeVendorRoots.length === 0
              ? {}
              : { runtimeVendorRoots: deps.service.runtimeVendorRoots }),
          }),
        );
      });
      return;
    case '/api/check-export':
      // 「检查导出网站」（ADR-0090）：与 /api/export 同款同步直回、body 不接受参数；
      // 检查的是会进 ZIP 的正式产物，只读、不取锁、不写盘。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendEnvelope(
          res,
          await checkExportedSiteForStudio(deps.service.root, {
            appVersion: deps.service.appVersion,
            now: deps.service.importDeps.now,
            newId: deps.service.importDeps.newId,
            ...(deps.service.productionStyleFamilyRoots.length === 0
              ? {}
              : { productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots }),
            ...(deps.service.runtimeVendorRoots.length === 0
              ? {}
              : { runtimeVendorRoots: deps.service.runtimeVendorRoots }),
          }),
        );
      });
      return;
    case '/api/templates':
      // 模板清单（studio-http.md §3，Wave 5 S4）：GET 专用、无参数——只读列清单。
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(
          res,
          await listTemplates(
            deps.service.root,
            deps.service.builtinTemplatesDir === undefined
              ? {}
              : { builtinTemplatesDir: deps.service.builtinTemplatesDir },
          ),
        );
      });
      return;
    case '/api/site-templates':
      await respondRead(res, method, pathname, () => {
        sendEnvelope(res, { ok: true, value: listSiteTemplatesCatalog() });
      });
      return;
    case '/api/site/style-swap':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const mode = body['mode'];
        if (mode === 'theme-only') {
          const extra = Object.keys(body).filter((k) => k !== 'mode' && k !== 'theme');
          if (extra.length > 0) {
            sendEnvelope(res, usageFailure(extra[0]!, 'mode | theme', 'unexpected-field'));
            return;
          }
          const theme = body['theme'];
          if (!isRecord(theme)) {
            sendEnvelope(res, usageFailure('theme', 'object', describeType(theme)));
            return;
          }
          sendEnvelope(
            res,
            await deps.service.serializeWrite(() =>
              executeStyleSwap(
                deps.service.root,
                { mode: 'theme-only', theme },
                deps.service.styleSwapDeps,
              ),
            ),
          );
          return;
        }
        if (mode === 'remap-blocks') {
          const extra = Object.keys(body).filter(
            (k) => k !== 'mode' && k !== 'targetFamilyId' && k !== 'theme',
          );
          if (extra.length > 0) {
            sendEnvelope(
              res,
              usageFailure(extra[0]!, 'mode | targetFamilyId | theme', 'unexpected-field'),
            );
            return;
          }
          const targetFamilyId = body['targetFamilyId'];
          if (typeof targetFamilyId !== 'string') {
            sendEnvelope(
              res,
              usageFailure('targetFamilyId', 'string', describeType(targetFamilyId)),
            );
            return;
          }
          const theme = body['theme'];
          if (theme !== undefined && !isRecord(theme)) {
            sendEnvelope(res, usageFailure('theme', 'object | undefined', describeType(theme)));
            return;
          }
          sendEnvelope(
            res,
            await deps.service.serializeWrite(() =>
              executeStyleSwap(
                deps.service.root,
                {
                  mode: 'remap-blocks',
                  targetFamilyId,
                  ...(theme === undefined ? {} : { theme }),
                },
                deps.service.styleSwapDeps,
              ),
            ),
          );
          return;
        }
        if (mode === 'rebuild-starter') {
          const extra = Object.keys(body).filter((k) => k !== 'mode' && k !== 'starterTemplateId');
          if (extra.length > 0) {
            sendEnvelope(
              res,
              usageFailure(extra[0]!, 'mode | starterTemplateId', 'unexpected-field'),
            );
            return;
          }
          const starterTemplateId = body['starterTemplateId'];
          if (typeof starterTemplateId !== 'string') {
            sendEnvelope(
              res,
              usageFailure('starterTemplateId', 'string', describeType(starterTemplateId)),
            );
            return;
          }
          sendEnvelope(
            res,
            await deps.service.serializeWrite(() =>
              executeStyleSwap(
                deps.service.root,
                { mode: 'rebuild-starter', starterTemplateId },
                deps.service.styleSwapDeps,
              ),
            ),
          );
          return;
        }
        sendEnvelope(
          res,
          usageFailure(
            'mode',
            '"theme-only" | "remap-blocks" | "rebuild-starter"',
            describeType(mode),
          ),
        );
      });
      return;
    case '/api/site/style-swap/snapshot':
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(res, await readStyleSwapSnapshotSummary(deps.service.root));
      });
      return;
    case '/api/site/style-swap/restore':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('confirm', 'true', describeType(body)));
          return;
        }
        const extra = Object.keys(body).filter((k) => k !== 'confirm');
        if (extra.length > 0) {
          sendEnvelope(res, usageFailure(extra[0]!, 'only confirm is allowed', 'unexpected-field'));
          return;
        }
        if (body['confirm'] !== true) {
          sendEnvelope(res, usageFailure('confirm', 'true', describeType(body['confirm'])));
          return;
        }
        sendEnvelope(
          res,
          await deps.service.serializeWrite(() =>
            restoreStyleSwapSnapshot(deps.service.root, deps.service.styleSwapDeps),
          ),
        );
      });
      return;
    case '/api/blocks':
      await respondRead(res, method, pathname, async () => {
        const catalog = await deps.service.productionBlocksCatalog();
        sendEnvelope(res, catalog.ok ? { ok: true, value: blocksCatalog(catalog.value) } : catalog);
      });
      return;
    case '/api/compositions':
      if (method === 'POST') {
        await respondWrite(res, req, method, pathname, async (body) => {
          if (
            !isRecord(body) ||
            typeof body['pageId'] !== 'string' ||
            !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(body['pageId']) ||
            typeof body['name'] !== 'string' ||
            body['name'].trim().length === 0 ||
            Object.keys(body).some((key) => !['pageId', 'name', 'layout'].includes(key))
          ) {
            sendEnvelope(
              res,
              usageFailure('body', '{ pageId: ULID, name: string, layout }', describeType(body)),
            );
            return;
          }
          sendEnvelope(
            res,
            await deps.service.saveComposition({
              pageId: body['pageId'],
              name: body['name'].trim(),
              layout: body['layout'],
            }),
          );
        });
        return;
      }
      await respondRead(res, method, pathname, async () => {
        const catalog = await deps.service.productionCatalog();
        sendEnvelope(
          res,
          catalog.ok ? { ok: true, value: compositionsCatalog(catalog.value) } : catalog,
        );
      });
      return;
    case '/api/templates/duplicate':
      // 复制内置模板成项目模板（studio-http.md §3，Wave 9 S2）：body 只收 `{ from, to }`；
      // id 形状与「目标已存在」由服务层判定（usage / precondition）。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        const from = isRecord(body) ? body['from'] : undefined;
        const to = isRecord(body) ? body['to'] : undefined;
        if (typeof from !== 'string') {
          sendEnvelope(res, usageFailure('from', 'string', describeType(from)));
          return;
        }
        if (typeof to !== 'string') {
          sendEnvelope(res, usageFailure('to', 'string', describeType(to)));
          return;
        }
        sendEnvelope(
          res,
          await duplicateTemplate(
            deps.service.root,
            { from, to },
            {
              appVersion: deps.service.appVersion,
              onFilesWritten: deps.service.importDeps.onFilesWritten,
              ...(deps.service.builtinTemplatesDir === undefined
                ? {}
                : { builtinTemplatesDir: deps.service.builtinTemplatesDir }),
            },
          ),
        );
      });
      return;
    case '/api/template':
      // 换版式（studio-http.md §3，Wave 5 S4）：body 只收 `{ preset }`。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        const preset = isRecord(body) ? body['preset'] : undefined;
        if (typeof preset !== 'string') {
          sendEnvelope(res, usageFailure('preset', 'string', describeType(preset)));
          return;
        }
        sendEnvelope(
          res,
          await swapTemplate(
            deps.service.root,
            { preset },
            deps.service.builtinTemplatesDir === undefined
              ? { appVersion: deps.service.appVersion }
              : {
                  builtinTemplatesDir: deps.service.builtinTemplatesDir,
                  appVersion: deps.service.appVersion,
                },
          ),
        );
      });
      return;
    case '/api/publish/releases':
      if (runtimeMode !== 'server') {
        sendTransportFailure(res, notFound(`${method} ${pathname}`));
        return;
      }
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(res, await readWebReleases(deps.webRoot));
      });
      return;
    case '/api/publish-record':
      // 最近一次发布记录（studio-http.md §3）：只读 GET；没有发布过给 precondition / not-found。
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(res, await readLatestPublishRecord(deps.service.root));
      });
      return;
    case '/api/import/scan':
      await respondWrite(res, req, method, pathname, async (body) => {
        const directory = isRecord(body) ? body['directory'] : undefined;
        if (typeof directory !== 'string' || directory.length === 0) {
          sendEnvelope(res, usageFailure('directory', 'string', describeType(directory)));
          return;
        }
        const recursive = isRecord(body) ? body['recursive'] : undefined;
        if (recursive !== undefined && typeof recursive !== 'boolean') {
          sendEnvelope(
            res,
            usageFailure('recursive', 'boolean | undefined', describeType(recursive)),
          );
          return;
        }
        const append = isRecord(body) ? body['append'] : undefined;
        if (append !== undefined && typeof append !== 'boolean') {
          sendEnvelope(res, usageFailure('append', 'boolean | undefined', describeType(append)));
          return;
        }
        const result = await scanDirectory(deps.service.root, {
          directory,
          ...(recursive === undefined ? {} : { recursive }),
        });
        if (result.ok) {
          const scanEntries = result.value.candidates.map(
            (candidate): readonly [string, ScanSessionEntry] => [
              candidate.sha256,
              { path: candidate.path, width: candidate.width, height: candidate.height },
            ],
          );
          if (append === true) {
            deps.media.mergeScan(scanEntries);
          } else {
            // 默认保留最近一次成功扫描（studio-http.md §3 的 thumb 行）。
            deps.media.replaceScan(scanEntries);
          }
        }
        sendEnvelope(res, result);
      });
      return;
    case '/api/import/apply':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const directory = body['directory'];
        const files = body['files'];
        const createWorks = body['createWorks'];
        if (typeof directory !== 'string' || directory.length === 0) {
          sendEnvelope(res, usageFailure('directory', 'string', describeType(directory)));
          return;
        }
        if (!Array.isArray(files) || files.some((file) => typeof file !== 'string')) {
          sendEnvelope(res, usageFailure('files', 'string[]', describeType(files)));
          return;
        }
        // W16 F1-02 Stage B 返修（ADR-0084 / D-235）：导入只导照片。冻结契约保留
        // `createWorks` 字段形状，但当前唯一合法值是 false；true 在取锁前拒绝，
        // 不能绕过写入范围去建作品。
        if (createWorks !== false) {
          sendEnvelope(res, usageFailure('createWorks', 'false', describeType(createWorks)));
          return;
        }
        const applied = await applyImport(
          deps.service.root,
          { directory, files },
          deps.service.importDeps,
        );
        // 性能批（站长 2026-10-26 拍板）：导入期只出最小档缩略图（响应此刻就回），
        // 完整派生档锁外走受控队列后台补全并广播 assets.variants_ready（V-08 / P2-11）。
        if (applied.ok && deps.service.backgroundDerivation && deps.service.root !== null) {
          scheduleVariantCompletion(
            deps.service.root,
            applied.value.imported,
            deps.variantCompletion,
          );
        }
        sendEnvelope(res, applied);
      });
      return;
    case '/api/assets/rescan-exif':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendEnvelope(res, await rescanAssetsExif(deps.service.root, deps.service.importDeps));
      });
      return;
    case '/api/media-protection/reapply':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendEnvelope(
          res,
          await reapplyProjectMediaProtection(deps.service.root, deps.service.importDeps),
        );
      });
      return;
    case '/api/content/assets/batch':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const ids: unknown = body['ids'];
        if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string')) {
          sendEnvelope(res, usageFailure('ids', 'non-empty string array', describeType(ids)));
          return;
        }
        const rating = body['rating'];
        if (
          rating !== undefined &&
          (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 0 || rating > 5)
        ) {
          sendEnvelope(res, usageFailure('rating', '0 | 1 | 2 | 3 | 4 | 5', describeType(rating)));
          return;
        }
        const pickFlag = body['pickFlag'];
        if (
          pickFlag !== undefined &&
          pickFlag !== 'unflagged' &&
          pickFlag !== 'picked' &&
          pickFlag !== 'rejected'
        ) {
          sendEnvelope(
            res,
            usageFailure('pickFlag', '"unflagged" | "picked" | "rejected"', describeType(pickFlag)),
          );
          return;
        }
        const isStringMap = (value: unknown): value is Record<string, string> =>
          isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
        const locationName = body['locationName'];
        if (locationName !== undefined && !isStringMap(locationName)) {
          sendEnvelope(
            res,
            usageFailure('locationName', 'Record<string, string>', describeType(locationName)),
          );
          return;
        }
        const text = body['text'];
        if (text !== undefined && !isStringMap(text)) {
          sendEnvelope(res, usageFailure('text', 'Record<string, string>', describeType(text)));
          return;
        }
        sendEnvelope(
          res,
          await batchUpdateAssets(
            deps.service.root,
            {
              ids: ids as string[],
              ...(rating === undefined ? {} : { rating: rating as 0 | 1 | 2 | 3 | 4 | 5 }),
              ...(pickFlag === undefined ? {} : { pickFlag }),
              ...(locationName === undefined ? {} : { locationName }),
              ...(text === undefined ? {} : { text }),
            },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/content/works/batch-create':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const mode = body['mode'];
        const assetIds: unknown = body['assetIds'];
        if (mode !== 'single' && mode !== 'series') {
          sendEnvelope(res, usageFailure('mode', '"single" | "series"', describeType(mode)));
          return;
        }
        if (
          !Array.isArray(assetIds) ||
          assetIds.length === 0 ||
          assetIds.some((id) => typeof id !== 'string')
        ) {
          sendEnvelope(
            res,
            usageFailure('assetIds', 'non-empty string array', describeType(assetIds)),
          );
          return;
        }
        if (mode === 'single') {
          sendEnvelope(
            res,
            await batchCreateWorks(
              deps.service.root,
              { mode: 'single', assetIds: assetIds as string[] },
              deps.service.importDeps,
            ),
          );
          return;
        }
        const title = body['title'];
        if (title !== undefined && typeof title !== 'string') {
          sendEnvelope(res, usageFailure('title', 'string | undefined', describeType(title)));
          return;
        }
        const coverAssetId = body['coverAssetId'];
        if (
          coverAssetId !== undefined &&
          coverAssetId !== null &&
          typeof coverAssetId !== 'string'
        ) {
          sendEnvelope(
            res,
            usageFailure('coverAssetId', 'string | null | undefined', describeType(coverAssetId)),
          );
          return;
        }
        sendEnvelope(
          res,
          await batchCreateWorks(
            deps.service.root,
            {
              mode: 'series',
              assetIds: assetIds as string[],
              ...(title === undefined ? {} : { title }),
              ...(coverAssetId === undefined ? {} : { coverAssetId }),
            },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/content/work':
      // 建作品（studio-http.md §3）：body 形状在路由层把关（usage），存在性与
      // 业务约束（asset 在 assets.json、cover ∈ members）在服务层（precondition）。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const kind = body['kind'];
        if (kind !== 'single' && kind !== 'series') {
          sendEnvelope(res, usageFailure('kind', '"single" | "series"', describeType(kind)));
          return;
        }
        if (kind === 'single') {
          const assetId = body['assetId'];
          if (typeof assetId !== 'string') {
            sendEnvelope(res, usageFailure('assetId', 'string', describeType(assetId)));
            return;
          }
          sendEnvelope(
            res,
            await createWork(
              deps.service.root,
              { kind: 'single', assetId },
              deps.service.importDeps,
            ),
          );
          return;
        }
        const members = body['members'];
        if (
          !Array.isArray(members) ||
          members.length === 0 ||
          members.some((member) => typeof member !== 'string')
        ) {
          sendEnvelope(res, usageFailure('members', 'non-empty string[]', describeType(members)));
          return;
        }
        const coverAssetId = body['coverAssetId'];
        if (
          coverAssetId !== undefined &&
          coverAssetId !== null &&
          typeof coverAssetId !== 'string'
        ) {
          sendEnvelope(
            res,
            usageFailure('coverAssetId', 'string | null | undefined', describeType(coverAssetId)),
          );
          return;
        }
        sendEnvelope(
          res,
          await createWork(
            deps.service.root,
            {
              kind: 'series',
              members,
              ...(coverAssetId === undefined ? {} : { coverAssetId }),
            },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/content/page':
      // 建页面（studio-http.md §3，ADR-0056 / D-195）：body 形状在路由层把关
      //（usage），kind 只收四类可新建的——`kind: 'home'` 在这里就落 usage（首页
      // 不是可新建的类型）；业务约束（地址占用 / 父页 / I-07 / I-09）在服务层
      //（precondition / usage，studio-http.md §2 的信封口径）。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const kind = body['kind'];
        if (
          kind !== 'about' &&
          kind !== 'gallery' &&
          kind !== 'custom' &&
          kind !== 'detail-preset'
        ) {
          sendEnvelope(
            res,
            usageFailure(
              'kind',
              '"about" | "gallery" | "custom" | "detail-preset"',
              describeType(kind),
            ),
          );
          return;
        }
        const title = body['title'];
        if (typeof title !== 'string') {
          sendEnvelope(res, usageFailure('title', 'string', describeType(title)));
          return;
        }
        const address = body['address'];
        if (typeof address !== 'string') {
          sendEnvelope(res, usageFailure('address', 'string', describeType(address)));
          return;
        }
        const parentId = body['parentId'];
        if (parentId !== undefined && parentId !== null && typeof parentId !== 'string') {
          sendEnvelope(
            res,
            usageFailure('parentId', 'string | null | undefined', describeType(parentId)),
          );
          return;
        }
        const order = body['order'];
        if (order !== undefined && typeof order !== 'number') {
          sendEnvelope(res, usageFailure('order', 'number | undefined', describeType(order)));
          return;
        }
        const inNavigation = body['inNavigation'];
        if (inNavigation !== undefined && typeof inNavigation !== 'boolean') {
          sendEnvelope(
            res,
            usageFailure('inNavigation', 'boolean | undefined', describeType(inNavigation)),
          );
          return;
        }
        const result = await createPage(
          deps.service.root,
          {
            kind,
            title,
            address,
            ...(parentId === undefined ? {} : { parentId }),
            ...(order === undefined ? {} : { order }),
            ...(inNavigation === undefined ? {} : { inNavigation }),
          },
          deps.service.importDeps,
        );
        if (result.ok) {
          deps.service.bumpRevision();
          deps.hub.broadcast({
            type: 'state.changed',
            reason: 'page.created',
            id: result.value.id,
            path: `content/pages/${result.value.id}.md`,
          });
        }
        sendEnvelope(res, result);
      });
      return;
    case '/api/content/collection/assign':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const collectionId = body['collectionId'];
        const mode = body['mode'];
        const ids: unknown = body['ids'];
        if (
          typeof collectionId !== 'string' ||
          (mode !== 'single' && mode !== 'series' && mode !== 'works')
        ) {
          sendEnvelope(
            res,
            usageFailure('collectionId/mode', 'collection id and assignment mode', 'invalid'),
          );
          return;
        }
        if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== 'string')) {
          sendEnvelope(res, usageFailure('ids', 'non-empty string array', 'invalid'));
          return;
        }
        sendEnvelope(
          res,
          await assignTopic(
            deps.service.root,
            { collectionId, mode, ids: ids as string[] },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/content/collection/remove':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const collectionId = body['collectionId'];
        const workIds: unknown = body['workIds'];
        if (typeof collectionId !== 'string') {
          sendEnvelope(res, usageFailure('collectionId', 'string', describeType(collectionId)));
          return;
        }
        if (
          !Array.isArray(workIds) ||
          workIds.length === 0 ||
          workIds.some((id) => typeof id !== 'string')
        ) {
          sendEnvelope(
            res,
            usageFailure('workIds', 'non-empty string array', describeType(workIds)),
          );
          return;
        }
        sendEnvelope(
          res,
          await removeWorksFromCollection(
            deps.service.root,
            { collectionId, workIds: workIds as string[] },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/content/collection':
      // 建合集（studio-http.md §3）：order 取同级最大值 +1 在服务层。
      await respondWrite(res, req, method, pathname, async (body) => {
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const name = body['name'];
        if (typeof name !== 'string') {
          sendEnvelope(res, usageFailure('name', 'string', describeType(name)));
          return;
        }
        const parentId = body['parentId'];
        if (parentId !== undefined && parentId !== null && typeof parentId !== 'string') {
          sendEnvelope(
            res,
            usageFailure('parentId', 'string | null | undefined', describeType(parentId)),
          );
          return;
        }
        sendEnvelope(
          res,
          await createCollection(
            deps.service.root,
            {
              name,
              ...(parentId === undefined ? {} : { parentId }),
            },
            deps.service.importDeps,
          ),
        );
      });
      return;
    case '/api/mcp/presets':
      await respondRead(res, method, pathname, async () => {
        if (runtimeMode === 'desktop' && deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        const env: McpConfigEnv = {
          ...(deps.mcpConfigEnv ?? {}),
          productionStyleFamilyRoots:
            deps.mcpConfigEnv?.productionStyleFamilyRoots ??
            deps.service.productionStyleFamilyRoots,
          runtimeVendorRoots:
            deps.mcpConfigEnv?.runtimeVendorRoots ?? deps.service.runtimeVendorRoots,
        };
        const value = await buildMcpPresets({
          runtimeMode,
          projectRoot: deps.service.root,
          env,
          ...(deps.adminOrigin === undefined ? {} : { adminOrigin: deps.adminOrigin }),
        });
        sendEnvelope(res, { ok: true, value });
      });
      return;
    case '/api/mcp/apply':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (!isRecord(body)) {
          sendEnvelope(res, usageFailure('body', 'object', describeType(body)));
          return;
        }
        const extraKeys = Object.keys(body).filter((key) => key !== 'clientId');
        if (extraKeys.length > 0) {
          sendEnvelope(
            res,
            usageFailure(extraKeys[0]!, 'only clientId is allowed', 'unexpected-field'),
          );
          return;
        }
        const clientId = body['clientId'];
        if (!isMcpClientId(clientId)) {
          sendEnvelope(
            res,
            usageFailure(
              'clientId',
              Array.from(AUTO_APPLY_CLIENTS).join(' | '),
              typeof clientId === 'string' ? clientId : describeType(clientId),
            ),
          );
          return;
        }
        const env: McpConfigEnv = {
          ...(deps.mcpConfigEnv ?? {}),
          productionStyleFamilyRoots:
            deps.mcpConfigEnv?.productionStyleFamilyRoots ??
            deps.service.productionStyleFamilyRoots,
          runtimeVendorRoots:
            deps.mcpConfigEnv?.runtimeVendorRoots ?? deps.service.runtimeVendorRoots,
        };
        sendEnvelope(
          res,
          await applyMcpClientConfig({
            clientId,
            projectRoot: deps.service.root,
            env,
          }),
        );
      });
      return;
    case '/api/deploy/overview':
      await respondRead(res, method, pathname, async () => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(res, await readDeployOverviewForStudio(deps.service.root));
      });
      return;
    case '/api/deploy/targets':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(res, await saveDeployTargetForStudio(deps.service.root, body));
      });
      return;
    case '/api/deploy/preflight':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(
          res,
          await preflightDeployForStudio(
            deps.service.root,
            {
              appVersion: deps.service.appVersion,
              now: deps.service.importDeps.now,
              newId: deps.service.importDeps.newId,
              productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
              runtimeVendorRoots: deps.service.runtimeVendorRoots,
              ...(deps.deployFetchImpl === undefined ? {} : { fetchImpl: deps.deployFetchImpl }),
            },
            body,
          ),
        );
      });
      return;
    case '/api/deploy/plan':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        sendEnvelope(
          res,
          await planDeployForStudio(
            deps.service.root,
            {
              appVersion: deps.service.appVersion,
              now: deps.service.importDeps.now,
              newId: deps.service.importDeps.newId,
              productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
              runtimeVendorRoots: deps.service.runtimeVendorRoots,
              ...(deps.deployFetchImpl === undefined ? {} : { fetchImpl: deps.deployFetchImpl }),
            },
            body,
          ),
        );
      });
      return;
    case '/api/deploy/sync':
      await respondWrite(res, req, method, pathname, (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        const registry = deps.deployTaskRegistry ?? fallbackDeployTasks;
        const envelope = startDeploySyncForStudio(
          deps.service.root,
          deps.service.taskRunner,
          registry,
          {
            appVersion: deps.service.appVersion,
            now: deps.service.importDeps.now,
            newId: deps.service.importDeps.newId,
            productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
            runtimeVendorRoots: deps.service.runtimeVendorRoots,
            ...(deps.deployFetchImpl === undefined ? {} : { fetchImpl: deps.deployFetchImpl }),
          },
          body,
        );
        sendEnvelope(res, envelope, envelope.ok ? 202 : 200);
      });
      return;
    case '/api/deploy/rollback':
      await respondWrite(res, req, method, pathname, (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        const registry = deps.deployTaskRegistry ?? fallbackDeployTasks;
        const envelope = startDeployRollbackForStudio(
          deps.service.root,
          deps.service.taskRunner,
          registry,
          {
            appVersion: deps.service.appVersion,
            now: deps.service.importDeps.now,
            newId: deps.service.importDeps.newId,
            productionStyleFamilyRoots: deps.service.productionStyleFamilyRoots,
            runtimeVendorRoots: deps.service.runtimeVendorRoots,
            ...(deps.deployFetchImpl === undefined ? {} : { fetchImpl: deps.deployFetchImpl }),
          },
          body,
        );
        sendEnvelope(res, envelope, envelope.ok ? 202 : 200);
      });
      return;
    case '/api/deploy/snapshots/clear':
      await respondWrite(res, req, method, pathname, async (body) => {
        if (deps.service.root === null) {
          sendEnvelope(res, notOpen());
          return;
        }
        if (body !== undefined && (!isRecord(body) || Object.keys(body).length > 0)) {
          sendEnvelope(res, usageFailure('body', '{} 或省略', describeType(body)));
          return;
        }
        sendEnvelope(res, await clearDeploySnapshotsForStudio(deps.service.root));
      });
      return;
    default:
      sendTransportFailure(res, notFound(`${method} ${pathname}`));
  }
}

/** —— GET /api/preview/:locale/* —— */
async function servePreview(
  res: ServerResponse,
  deps: RouterDeps,
  locale: string,
  rest: string,
): Promise<void> {
  const root = deps.service.root;
  if (root === null) {
    // 还没打开项目就没有预览目录可谈；与「文件不存在」一样按 404 处理。
    sendTransportFailure(res, notFound(`/api/preview/${locale}/${rest}`));
    return;
  }
  let segments: string[];
  try {
    segments = rest
      .split('/')
      .filter((segment) => segment.length > 0)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    sendTransportFailure(res, notFound(`/api/preview/${locale}/${rest}`));
    return;
  }
  const target = resolvePreviewPath(root, locale, segments);
  const previewBase = resolvePreviewPath(root, locale, []);
  const previewRoot = resolve(join(root, 'dist', '.preview'));
  if (
    target === null ||
    previewBase === null ||
    !(await servePreviewFile(res, target, previewBase, { previewRoot, locale }))
  ) {
    sendTransportFailure(res, notFound(`/api/preview/${locale}/${rest}`));
  }
}

/** GET 专用路由的公共门：方法不对就是 404。 */
async function respondRead(
  res: ServerResponse,
  method: string,
  pathname: string,
  respond: () => void | Promise<void>,
): Promise<void> {
  if (method !== 'GET') {
    sendTransportFailure(res, notFound(`${method} ${pathname}`));
    return;
  }
  await respond();
}

/** 二进制分片写路由的公共门：严格执行四重 CSRF 前三道门。 */
async function respondBinaryChunkWrite(
  res: ServerResponse,
  req: IncomingMessage,
  method: string,
  deps: RouterDeps,
  handle: () => Promise<void>,
): Promise<void> {
  const expectedOrigin =
    deps.serverAuth?.expectedOrigin ??
    (deps.adminOrigin !== undefined ? normalizeOrigin(deps.adminOrigin) : null);
  const csrfFailure = checkBinaryChunkCsrf(method, req.headers, { expectedOrigin });
  if (csrfFailure !== null) {
    sendTransportFailure(res, csrfFailure, req);
    return;
  }
  await handle();
}

function sendAuthActionResponse(res: ServerResponse, action: AuthActionResponse): void {
  if (action.headers !== undefined) {
    sendEnvelopeWithHeaders(res, action.envelope, action.status, action.headers);
    return;
  }
  sendEnvelope(res, action.envelope, action.status);
}

/** 写路由的公共门：POST + JSON → 读体 → 交给回调（回调负责发响应）。 */
async function respondWrite(
  res: ServerResponse,
  req: IncomingMessage,
  method: string,
  pathname: string,
  handle: (body: unknown) => Promise<void> | void,
): Promise<void> {
  const shape = isJsonWriteRequest(method, req.headers);
  if (shape !== null) {
    sendTransportFailure(res, shape);
    return;
  }
  const body = await readJsonBody(req);
  if (!body.ok) {
    sendEnvelope(
      res,
      usageFailure('body', 'application/json', body.reason),
      body.reason === 'too-large' ? 413 : 200,
    );
    return;
  }
  await handle(body.value);
}

function describeType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

/** 项目还没 open 时的统一业务失败（200 + precondition，studio-http.md §3）。 */
function notOpen(): StudioEnvelope {
  return {
    ok: false,
    errorKind: 'precondition',
    precondition: { reason: 'not-a-project' },
  };
}

function serverOnlyFailure() {
  return {
    status: 403 as const,
    body: {
      ok: false as const,
      errorKind: 'precondition' as const,
      reason: 'server-only',
      precondition: { reason: 'server-only' },
    },
  };
}

const REMOTE_WINDOWS_DRIVE_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\r\n"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*(?:\\|\/)[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*|(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/\/?)[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*/gu;
const REMOTE_WINDOWS_UNC_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;])\\\\[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]+/gu;
const REMOTE_POSIX_HOST_RE =
  /(?<=^|[\s"'`(=:：，。、；（）【】「」『』《》“”‘’[{<,;]|file:\/\/)\/(?:Users|home|var|tmp|etc|opt|srv|root|mnt|app|data|private|usr|Library|Volumes|proc|sys|dev|run|boot|lib|lib64|bin|sbin|workspace|workspaces|media|nix|snap|storage|System|Applications)(?:\/[^\s"'`,;>)}\]：，。、；（）【】「」『』《》“”‘’]*)?/gu;

function escapeRemoteRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function redactRemoteHostString(value: string, serverRoot: string): string {
  if (value === '') {
    return value;
  }
  let redacted = value;
  const variants = new Set<string>();
  const resolvedRoot = resolve(serverRoot);
  for (const candidate of [serverRoot, resolvedRoot]) {
    const trimmed = candidate.replace(/[\\/]+$/u, '');
    if (trimmed.length > 0 && !/^[A-Za-z]:$/u.test(trimmed)) {
      variants.add(trimmed);
      variants.add(trimmed.replaceAll('\\', '/'));
      variants.add(trimmed.replaceAll('/', '\\'));
    }
  }
  const sorted = [...variants].sort((a, b) => b.length - a.length);
  for (const variant of sorted) {
    const flags = process.platform === 'win32' || /^[A-Za-z]:/u.test(variant) ? 'giu' : 'gu';
    const pattern = `(?<=^|[\\s"'\`(=:：，。、；（）【】「」『』《》“”‘’\\[{<,;]|file:\\/\\/\\/?)${escapeRemoteRegExp(variant)}(?=$|[\\\\/\\s"'\`,;>:)}\\]：，。、；（）【】「」『』《》“”‘’])`;
    redacted = redacted.replace(new RegExp(pattern, flags), '.');
  }
  return redacted
    .replace(REMOTE_WINDOWS_UNC_RE, '[redacted]')
    .replace(REMOTE_WINDOWS_DRIVE_RE, '[redacted]')
    .replace(REMOTE_POSIX_HOST_RE, '[redacted]');
}

function redactRemoteRpcValue(
  value: unknown,
  serverRoot: string,
  parseJsonStrings = true,
): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (parseJsonStrings) {
      const trimmed = value.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(value);
          if (typeof parsed === 'object' && parsed !== null) {
            return JSON.stringify(redactRemoteRpcValue(parsed, serverRoot, false), null, 2);
          }
        } catch {
          // Fall back to direct string redaction when string is not valid JSON.
        }
      }
    }
    return redactRemoteHostString(value, serverRoot);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactRemoteRpcValue(item, serverRoot, parseJsonStrings));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (key === 'root' && typeof val === 'string') {
        const redactedRoot = redactRemoteHostString(val, serverRoot);
        out[key] = redactedRoot === val && val === serverRoot ? '.' : redactedRoot;
      } else {
        out[key] = redactRemoteRpcValue(val, serverRoot, parseJsonStrings);
      }
    }
    return out;
  }
  return value;
}

function sendRawJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  if (res.writableEnded) {
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(Buffer.byteLength(payload)),
    ...(status === 413 ? { connection: 'close' } : {}),
    ...(extraHeaders ?? {}),
  });
  res.end(payload);
}

const SUPPORTED_MCP_PROTOCOL_VERSIONS: ReadonlySet<string> = new Set([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

async function handleRemoteMcpRoute(
  req: IncomingMessage,
  res: ServerResponse,
  method: string,
  runtimeMode: StudioRuntimeMode,
  deps: RouterDeps,
): Promise<void> {
  if (runtimeMode === 'desktop') {
    sendTransportFailure(res, serverOnlyFailure());
    return;
  }

  const headerSessionIdRaw = req.headers['mcp-session-id'];
  const headerSessionId =
    typeof headerSessionIdRaw === 'string' && headerSessionIdRaw.trim().length > 0
      ? headerSessionIdRaw.trim()
      : undefined;
  const isGracefulDelete = method === 'DELETE' && headerSessionId !== undefined;

  if (method !== 'POST' && !isGracefulDelete) {
    sendRawJson(
      res,
      405,
      {
        ok: false,
        errorKind: 'usage',
        usage: { arg: 'method', expected: 'POST', received: method },
      },
      { allow: 'POST' },
    );
    return;
  }

  const startedMs = Date.now();
  const nowDate = deps.service.importDeps.now();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const clientIp = extractTrustedClientIp(req);
  const guard = getMcpSecurityGuard(deps.service);
  const tokenRoot = deps.service.root ?? deps.pinnedProjectRoot;

  const writeAudit = async (entry: {
    readonly tokenId: string | null;
    readonly label: string | null;
    readonly method: string;
    readonly tool?: string;
    readonly outcome: string;
    readonly status: number;
  }): Promise<void> => {
    if (tokenRoot === undefined) {
      return;
    }
    await appendMcpAuditEvent(tokenRoot, {
      ts: nowIso,
      tokenId: entry.tokenId,
      label: entry.label,
      source: clientIp,
      method: entry.method,
      ...(entry.tool === undefined ? {} : { tool: entry.tool }),
      outcome: entry.outcome,
      status: entry.status,
      durationMs: Math.max(0, Date.now() - startedMs),
    });
  };

  const lockout = guard.checkAuthLockout(clientIp, nowMs);
  if (!lockout.allowed) {
    const retryAfterSec = lockout.retryAfterSec ?? 60;
    if (guard.shouldLogAuthLockout(clientIp, nowMs)) {
      await writeAudit({
        tokenId: null,
        label: null,
        method: 'auth',
        outcome: 'auth-locked',
        status: 429,
      });
    }
    sendTransportFailure(res, {
      status: 429,
      body: {
        ok: false,
        errorKind: 'precondition',
        reason: 'rate-limited',
        retryAfterSec,
      },
      headers: { 'retry-after': String(retryAfterSec) },
    });
    return;
  }

  const tokenManager = new McpTokenManager({
    now: deps.service.importDeps.now,
    newId: deps.service.importDeps.newId,
  });
  const verified =
    tokenRoot === undefined
      ? { ok: false as const, reason: 'missing' as const }
      : await tokenManager.verifyBearerHeader(tokenRoot, req.headers['authorization']);
  if (!verified.ok) {
    if (verified.reason === 'store-corrupt') {
      await writeAudit({
        tokenId: null,
        label: null,
        method: 'auth',
        outcome: 'token-store-corrupt',
        status: 503,
      });
      sendRawJson(res, 503, {
        ok: false,
        errorKind: 'precondition',
        reason: 'mcp-token-store-corrupt',
        precondition: { reason: 'mcp-token-store-corrupt' },
      });
      return;
    }
    const failureState = guard.recordAuthFailure(clientIp, nowMs);
    if (failureState.locked) {
      const retryAfterSec = failureState.retryAfterSec ?? 60;
      await writeAudit({
        tokenId: null,
        label: null,
        method: 'auth',
        outcome: `auth-locked-${verified.reason}`,
        status: 429,
      });
      sendTransportFailure(res, {
        status: 429,
        body: {
          ok: false,
          errorKind: 'precondition',
          reason: 'rate-limited',
          retryAfterSec,
        },
        headers: { 'retry-after': String(retryAfterSec) },
      });
      return;
    }
    await writeAudit({
      tokenId: null,
      label: null,
      method: 'auth',
      outcome: `auth-${verified.reason}`,
      status: 401,
    });
    sendTransportFailure(res, {
      status: 401,
      body: {
        ok: false,
        errorKind: 'precondition',
        reason: verified.reason === 'expired' ? 'mcp-token-expired' : 'mcp-token',
        precondition: {
          reason: verified.reason === 'expired' ? 'mcp-token-expired' : 'mcp-token',
        },
      },
      headers: { 'www-authenticate': 'Bearer' },
    });
    return;
  }
  guard.recordAuthSuccess(clientIp);
  const tokenMeta = verified.token;
  const tokenScope = tokenMeta.scope ?? 'read-write';
  const rateLimitKey = tokenMeta.tokenId || clientIp;

  if (deps.service.root === null) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'no-project-open',
      status: 409,
    });
    sendRawJson(res, 409, {
      ok: false,
      errorKind: 'precondition',
      precondition: { reason: 'no-project-open' },
    });
    return;
  }

  const rawHeaderProtocolVersion = req.headers['mcp-protocol-version'];
  const headerProtocolVersion =
    typeof rawHeaderProtocolVersion === 'string' && rawHeaderProtocolVersion.trim().length > 0
      ? rawHeaderProtocolVersion.trim()
      : undefined;
  if (
    headerProtocolVersion !== undefined &&
    !SUPPORTED_MCP_PROTOCOL_VERSIONS.has(headerProtocolVersion)
  ) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: isGracefulDelete ? 'session/delete' : 'http',
      outcome: 'unsupported-protocol-version',
      status: 400,
    });
    sendRawJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32600,
        message: `Unsupported MCP-Protocol-Version header: ${headerProtocolVersion}`,
      },
    });
    return;
  }

  if (isGracefulDelete) {
    const rateDecision = guard.consumeRpcQuota(rateLimitKey, nowMs);
    if (!rateDecision.allowed) {
      const retryAfterSec = rateDecision.retryAfterSec ?? 60;
      await writeAudit({
        tokenId: tokenMeta.tokenId,
        label: tokenMeta.label,
        method: 'session/delete',
        outcome: 'rate-limited',
        status: 429,
      });
      sendRawJson(
        res,
        429,
        {
          ok: false,
          errorKind: 'precondition',
          reason: 'rate-limited',
          retryAfterSec,
        },
        { 'retry-after': String(retryAfterSec) },
      );
      return;
    }
    const deleted = getRemoteMcpSessionStore(deps.service).deleteSession(
      tokenMeta.tokenId,
      headerSessionId,
    );
    if (!deleted) {
      await writeAudit({
        tokenId: tokenMeta.tokenId,
        label: tokenMeta.label,
        method: 'session/delete',
        outcome: 'invalid-session',
        status: 404,
      });
      sendRawJson(res, 404, {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message: 'Unknown or expired Mcp-Session-Id',
        },
      });
      return;
    }
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'session/delete',
      outcome: 'ok',
      status: 204,
    });
    if (!res.writableEnded) {
      res.writeHead(204, {
        'cache-control': 'no-store',
        'content-length': '0',
      });
      res.end();
    }
    return;
  }

  const contentType = req.headers['content-type'];
  if (
    typeof contentType !== 'string' ||
    !contentType.toLowerCase().startsWith('application/json')
  ) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'unsupported-media-type',
      status: 415,
    });
    sendRawJson(res, 415, {
      ok: false,
      errorKind: 'usage',
      usage: {
        arg: 'content-type',
        expected: 'application/json',
        received: contentType ?? '(missing)',
      },
    });
    return;
  }

  const body = await readJsonBody(req);
  if (!body.ok) {
    if (body.reason === 'too-large') {
      await writeAudit({
        tokenId: tokenMeta.tokenId,
        label: tokenMeta.label,
        method: 'http',
        outcome: 'payload-too-large',
        status: 413,
      });
      sendRawJson(res, 413, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Request body exceeds 1 MiB limit' },
      });
      return;
    }
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'parse-error',
      status: 400,
    });
    sendRawJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON' },
    });
    return;
  }

  const rawBody = body.value;
  if (Array.isArray(rawBody)) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'invalid-request',
      status: 400,
    });
    sendRawJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32600,
        message:
          'Invalid Request: JSON-RPC batch arrays are not supported; send a single JSON-RPC 2.0 object',
      },
    });
    return;
  }
  if (!isRecord(rawBody)) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'invalid-request',
      status: 400,
    });
    sendRawJson(res, 400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request: JSON-RPC message must be an object' },
    });
    return;
  }

  const hasId = Object.hasOwn(rawBody, 'id');
  const rawId = rawBody['id'];
  const validId =
    !hasId ||
    rawId === null ||
    typeof rawId === 'string' ||
    (typeof rawId === 'number' && Number.isFinite(rawId));
  const id: string | number | null =
    rawId === null || typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;
  if (!validId || rawBody['jsonrpc'] !== '2.0' || typeof rawBody['method'] !== 'string') {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: 'http',
      outcome: 'invalid-request',
      status: 400,
    });
    sendRawJson(res, 400, {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid Request: invalid JSON-RPC 2.0 envelope' },
    });
    return;
  }

  const rpcMethod = rawBody['method'];
  const rpcParams = Object.hasOwn(rawBody, 'params') ? rawBody['params'] : undefined;
  const toolName =
    rpcMethod === 'tools/call' && isRecord(rpcParams) && typeof rpcParams['name'] === 'string'
      ? rpcParams['name']
      : undefined;

  const rateDecision = guard.consumeRpcQuota(rateLimitKey, nowMs, toolName);
  if (!rateDecision.allowed) {
    const retryAfterSec = rateDecision.retryAfterSec ?? 60;
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: rpcMethod,
      ...(toolName === undefined ? {} : { tool: toolName }),
      outcome: rateDecision.bucket === 'heavy-tool' ? 'heavy-rate-limited' : 'rate-limited',
      status: 429,
    });
    sendRawJson(
      res,
      429,
      {
        ok: false,
        errorKind: 'precondition',
        reason: 'rate-limited',
        retryAfterSec,
      },
      { 'retry-after': String(retryAfterSec) },
    );
    return;
  }

  const scopeCheck = isMcpCallAllowedForScope(tokenScope, rpcMethod, rpcParams);
  if (!scopeCheck.allowed) {
    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: rpcMethod,
      ...(toolName === undefined ? {} : { tool: toolName }),
      outcome: 'scope-denied',
      status: 403,
    });
    sendRawJson(res, 403, {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32003,
        message: 'Forbidden: read-only token cannot call mutating MCP tools',
      },
    });
    return;
  }

  const sessionStore = getRemoteMcpSessionStore(deps.service);
  const activeProjectRoot = deps.service.root;
  const createSessionServer = () =>
    createMcpServer({
      root: activeProjectRoot,
      quiet: true,
      serverMode: true,
      tokenScope,
      ownerTokenId: tokenMeta.tokenId,
      sessionOwnership: {
        bind: (collabSessionId, ownerTokenId) =>
          sessionStore.bindCollabSession(collabSessionId, ownerTokenId),
        owns: (collabSessionId, ownerTokenId) =>
          sessionStore.ownsCollabSession(collabSessionId, ownerTokenId),
        release: (collabSessionId) => sessionStore.releaseCollabSession(collabSessionId),
      },
      deps: deps.service.kernelDeps,
    });

  const isReadOnlyCall = isMcpCallAllowedForScope('read-only', rpcMethod, rpcParams).allowed;
  let releaseWriteSlot: (() => void) | null = null;
  if (!isReadOnlyCall) {
    try {
      releaseWriteSlot = await sessionStore.acquireWriteSlot();
    } catch {
      sendRawJson(res, 503, {
        ok: false,
        errorKind: 'precondition',
        reason: 'mcp-shutting-down',
        precondition: { reason: 'mcp-shutting-down' },
      });
      return;
    }
  }
  try {
    let activeSession;
    if (rpcMethod === 'initialize') {
      activeSession = sessionStore.createSession(tokenMeta.tokenId, createSessionServer, nowMs);
    } else {
      const resolved = sessionStore.resolveSession(
        tokenMeta.tokenId,
        headerSessionId,
        createSessionServer,
        nowMs,
      );
      if (!resolved.ok) {
        await writeAudit({
          tokenId: tokenMeta.tokenId,
          label: tokenMeta.label,
          method: rpcMethod,
          ...(toolName === undefined ? {} : { tool: toolName }),
          outcome: 'invalid-session',
          status: 404,
        });
        sendRawJson(res, 404, {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32001,
            message: 'Unknown or expired Mcp-Session-Id; call initialize to start a new session',
          },
        });
        return;
      }
      activeSession = resolved.entry;
    }

    if (rpcMethod !== 'initialize' && headerProtocolVersion !== undefined) {
      activeSession.server.syncHeaderProtocolVersion(headerProtocolVersion);
    }

    const rpcResponse = await activeSession.server.handleRequest({
      jsonrpc: '2.0',
      ...(hasId ? { id } : {}),
      method: rpcMethod,
      ...(Object.hasOwn(rawBody, 'params') ? { params: rpcParams } : {}),
    });

    const responseProtocolVersion = activeSession.server.getProtocolVersion();

    if (rpcResponse === null) {
      await writeAudit({
        tokenId: tokenMeta.tokenId,
        label: tokenMeta.label,
        method: rpcMethod,
        ...(toolName === undefined ? {} : { tool: toolName }),
        outcome: 'ok',
        status: 202,
      });
      if (!res.writableEnded) {
        res.writeHead(202, {
          'cache-control': 'no-store',
          'content-length': '0',
          'mcp-session-id': activeSession.mcpSessionId,
          'mcp-protocol-version': responseProtocolVersion,
        });
        res.end();
      }
      return;
    }

    const isRpcError = 'error' in rpcResponse;
    const isToolError =
      !isRpcError &&
      'result' in rpcResponse &&
      isRecord(rpcResponse.result) &&
      rpcResponse.result['isError'] === true;

    if (rpcMethod === 'tools/call' && !isRpcError && !isToolError) {
      if (!isReadOnlyCall) {
        deps.service.bumpRevision();
      }
      await deps.collabSync?.syncNow();
    }

    await writeAudit({
      tokenId: tokenMeta.tokenId,
      label: tokenMeta.label,
      method: rpcMethod,
      ...(toolName === undefined ? {} : { tool: toolName }),
      outcome: isRpcError ? 'rpc-error' : isToolError ? 'tool-error' : 'ok',
      status: 200,
    });

    sendRawJson(res, 200, redactRemoteRpcValue(rpcResponse, deps.service.root), {
      'mcp-session-id': activeSession.mcpSessionId,
      'mcp-protocol-version': responseProtocolVersion,
    });
  } finally {
    releaseWriteSlot?.();
  }
}
