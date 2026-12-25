/**
 * `psb mcp` 交互式原型域工具集（ADR-0113 / Track 2B）：
 * - `psb_prototype_init`：创建 `.studio/ai-prototypes/<id>/` 骨架（附 MCP Apps `_meta['ui/resourceUri']`）
 * - `psb_prototype_check`：四维规范检查，可选 `autoFix` 与 `visual`（附 MCP Apps `_meta['ui/resourceUri']`）
 * - `psb_prototype_promote`：四步转正工厂（支持 `dryRun` 与安全档位暂存/提交）
 * - `psb_prototype_clone_block`：从官方或项目板块复制骨架到原型沙盒用于定制
 */

import type { PrototypeTargetPageKind } from '@psb/project-io';

import {
  autoFixPrototype,
  checkPrototype,
  cloneBlockToPrototype,
  initPrototype,
  promotePrototype,
} from '../../prototype/factory.js';
import {
  assertNoServerRootOverride,
  assertRemoteSessionOwnership,
  boundSessionIdForRoot,
  effectiveDeps,
  errorResult,
  isServerMode,
  okResult,
  redactHostPath,
  targetRootOf,
  type McpRuntimeContext,
  type McpToolCallResult,
  type McpToolDefinition,
  type McpToolEntry,
} from './shared.js';

const PROTOTYPE_LAB_RESOURCE_URI = 'ui://light-studio/prototype-lab';

function failureToMcpError(ctx: McpRuntimeContext, failure: unknown): McpToolCallResult {
  const serialized = JSON.parse(redactHostPath(JSON.stringify(failure), ctx)) as Record<
    string,
    unknown
  >;
  const rawMessage =
    typeof serialized['message'] === 'string'
      ? serialized['message']
      : typeof serialized['errorKind'] === 'string'
        ? `操作失败：${serialized['errorKind']}`
        : '操作失败';
  return errorResult(redactHostPath(rawMessage, ctx), serialized);
}

function optionalStr(args: Record<string, unknown>, key: string): string | undefined {
  const raw = args[key];
  return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
}

function optionalStrArray(
  args: Record<string, unknown>,
  key: string,
): readonly string[] | undefined {
  const raw = args[key];
  if (!Array.isArray(raw)) return undefined;
  const items = raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  return items.length > 0 ? items : undefined;
}

export const PROTOTYPE_TOOL_ENTRIES: readonly McpToolEntry[] = [
  {
    definition: {
      name: 'psb_prototype_init',
      description:
        '在 .studio/ai-prototypes/<id>/ 初始化同源交互原型工作区骨架（支持传入初始 fragment.html / style.css / script.mjs / data.json）。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: '原型 ID（小写字母、数字、连字符）' },
          title: { type: 'string', description: '原型中文展示标题' },
          targetPageKinds: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['home', 'gallery', 'about', 'detail-preset', 'custom'],
            },
            description: '目标适用页面类型',
          },
          html: { type: 'string', description: '初始 fragment.html 片段' },
          css: { type: 'string', description: '初始 style.css 样式' },
          script: { type: 'string', description: '可选交互脚本 script.mjs' },
          dataJson: { type: 'string', description: '可选预览数据 data.json' },
          root: { type: 'string', description: '可选项目根目录（仅 stdio 本机模式）' },
        },
      },
      annotations: {
        title: '初始化交互原型骨架',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: {
        'ui/resourceUri': PROTOTYPE_LAB_RESOURCE_URI,
      },
    } as McpToolDefinition,
    async handler(ctx, args) {
      const guard = assertNoServerRootOverride(ctx, args);
      if (guard !== null) return guard;
      const id = optionalStr(args, 'id');
      if (id === undefined) {
        return errorResult('缺少必填参数 id');
      }
      const root = targetRootOf(ctx, args);
      const deps = effectiveDeps(ctx.deps);
      const title = optionalStr(args, 'title');
      const targetPageKinds = optionalStrArray(args, 'targetPageKinds') as
        readonly PrototypeTargetPageKind[] | undefined;
      const html = typeof args['html'] === 'string' ? args['html'] : undefined;
      const css = typeof args['css'] === 'string' ? args['css'] : undefined;
      const script = typeof args['script'] === 'string' ? args['script'] : undefined;
      const dataJson = typeof args['dataJson'] === 'string' ? args['dataJson'] : undefined;

      const res = await initPrototype(
        root,
        {
          id: id.trim(),
          title: title ?? id.trim(),
          ...(targetPageKinds === undefined ? {} : { targetPageKinds }),
          ...(html === undefined ? {} : { html }),
          ...(css === undefined ? {} : { css }),
          ...(script === undefined ? {} : { script }),
          ...(dataJson === undefined ? {} : { dataJson }),
        },
        deps,
      );
      if (!res.ok) {
        return failureToMcpError(ctx, res.failure);
      }
      return okResult({
        protoId: res.value.manifest.id,
        path: isServerMode(ctx) ? `.studio/ai-prototypes/${res.value.manifest.id}` : res.value.path,
        manifest: res.value.manifest,
        files: Object.keys(res.value.files).sort(),
        uiResourceUri: PROTOTYPE_LAB_RESOURCE_URI,
      });
    },
  },

  {
    definition: {
      name: 'psb_prototype_check',
      description:
        '对交互原型执行四维规范审计（HTML / CSS / script.mjs / 可选视觉渲染），返回红黄绿灯报告；支持 autoFix 自动修复可确定性问题。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: '原型 ID' },
          autoFix: {
            type: 'boolean',
            description: '是否先执行确定性无损修复（去 BOM / 尾随空格 / 空注释等）',
          },
          visual: { type: 'boolean', description: '是否启用可选真实浏览器多视口采样' },
          root: { type: 'string', description: '可选项目根目录（仅 stdio 本机模式）' },
        },
      },
      annotations: {
        title: '检查与自动修复原型',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: {
        'ui/resourceUri': PROTOTYPE_LAB_RESOURCE_URI,
      },
    } as McpToolDefinition,
    async handler(ctx, args) {
      const guard = assertNoServerRootOverride(ctx, args);
      if (guard !== null) return guard;
      const id = optionalStr(args, 'id');
      if (id === undefined) {
        return errorResult('缺少必填参数 id');
      }
      const root = targetRootOf(ctx, args);
      const deps = effectiveDeps(ctx.deps);
      const autoFix = args['autoFix'] === true;
      const visual = args['visual'] === true;

      let autoFixed = false;
      let fixedReasons: readonly string[] = [];
      if (autoFix) {
        const fixed = await autoFixPrototype(root, id.trim(), deps);
        if (!fixed.ok) {
          return failureToMcpError(ctx, fixed.failure);
        }
        autoFixed = fixed.value.fixesApplied.length > 0;
        fixedReasons = fixed.value.fixesApplied;
        if (!visual) {
          return okResult({
            protoId: id.trim(),
            autoFixed,
            fixedReasons,
            report: fixed.value.report,
            uiResourceUri: PROTOTYPE_LAB_RESOURCE_URI,
          });
        }
      }

      const checked = await checkPrototype(
        root,
        id.trim(),
        deps,
        visual && deps.visualCaptureProvider !== undefined
          ? { visualCaptureProvider: deps.visualCaptureProvider }
          : undefined,
      );
      if (!checked.ok) {
        return failureToMcpError(ctx, checked.failure);
      }
      return okResult({
        protoId: id.trim(),
        autoFixed,
        fixedReasons,
        report: checked.value,
        uiResourceUri: PROTOTYPE_LAB_RESOURCE_URI,
      });
    },
  },

  {
    definition: {
      name: 'psb_prototype_promote',
      description:
        '四步转正工厂：将同源交互原型转为标准自定义板块（blocks/<blockId>/<version>/）。按项目 .studio/ai-policy.json 安全档位进入 .studio/ai-proposals/ 或直接落盘提交；支持 dryRun=true 零写盘预演。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: '待转正原型 ID' },
          blockId: {
            type: 'string',
            description: '可选自定义板块 slug（默认由原型 ID 规范化推导）',
          },
          version: { type: 'string', description: '可选 x.y.z 版本号（默认 1.0.0）' },
          addToPageId: { type: 'string', description: '可选转正后挂载到的页面 ID（如 home）' },
          dryRun: { type: 'boolean', description: '为 true 时仅执行检查与打包预览，零写盘' },
          noCommit: { type: 'boolean', description: '仅 auto 档位直写时跳过自动 git 提交' },
          sessionId: {
            type: 'string',
            description: '可选：当前活跃 AI 协作会话 ID（用于重入同会话写入锁）',
          },
          root: { type: 'string', description: '可选项目根目录（仅 stdio 本机模式）' },
        },
      },
      annotations: {
        title: '原型四步转正为正式板块',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async handler(ctx, args) {
      const guard = assertNoServerRootOverride(ctx, args);
      if (guard !== null) return guard;
      const id = optionalStr(args, 'id') ?? optionalStr(args, 'protoId');
      if (id === undefined) {
        return errorResult('缺少必填参数 id');
      }
      const root = targetRootOf(ctx, args);
      const deps = effectiveDeps(ctx.deps);
      const blockId = optionalStr(args, 'blockId');
      const version = optionalStr(args, 'version');
      const addToPageId = optionalStr(args, 'addToPageId');

      const explicitSessionId =
        typeof args['sessionId'] === 'string' && args['sessionId'].trim() !== ''
          ? args['sessionId'].trim()
          : undefined;
      const ownershipError = assertRemoteSessionOwnership(ctx, explicitSessionId);
      if (ownershipError !== null) {
        return ownershipError;
      }
      const resolvedSessionId = explicitSessionId ?? boundSessionIdForRoot(ctx, root);

      const res = await promotePrototype(
        root,
        {
          protoId: id.trim(),
          ...(blockId === undefined ? {} : { blockId: blockId.trim() }),
          ...(version === undefined ? {} : { version: version.trim() }),
          ...(addToPageId === undefined ? {} : { addToPageId: addToPageId.trim() }),
          dryRun: args['dryRun'] === true,
          noCommit: args['noCommit'] === true,
          ...(resolvedSessionId === undefined ? {} : { sessionId: resolvedSessionId }),
        },
        deps,
      );
      if (!res.ok) {
        return failureToMcpError(ctx, res.failure);
      }
      return okResult(res.value);
    },
  },

  {
    definition: {
      name: 'psb_prototype_clone_block',
      description:
        '从官方风格族或项目 blocks/ 复制一个已有板块到 .studio/ai-prototypes/<newProtoId>/ 作为可修改的交互原型。',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['fromBlockId', 'newProtoId'],
        properties: {
          fromBlockId: { type: 'string', description: '源板块 ID' },
          newProtoId: { type: 'string', description: '目标新原型 ID' },
          familyId: { type: 'string', description: '可选源官方风格族 ID' },
          version: { type: 'string', description: '可选源版本号' },
          title: { type: 'string', description: '可选新原型标题' },
          root: { type: 'string', description: '可选项目根目录（仅 stdio 本机模式）' },
        },
      },
      annotations: {
        title: '复制已有板块到原型沙盒',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async handler(ctx, args) {
      const guard = assertNoServerRootOverride(ctx, args);
      if (guard !== null) return guard;
      const fromBlockId = optionalStr(args, 'fromBlockId');
      const newProtoId = optionalStr(args, 'newProtoId');
      if (fromBlockId === undefined || newProtoId === undefined) {
        return errorResult('缺少必填参数 fromBlockId 或 newProtoId');
      }
      const root = targetRootOf(ctx, args);
      const deps = effectiveDeps(ctx.deps);
      const familyId = optionalStr(args, 'familyId');
      const version = optionalStr(args, 'version');
      const title = optionalStr(args, 'title');

      const res = await cloneBlockToPrototype(
        root,
        {
          fromBlockId: fromBlockId.trim(),
          newProtoId: newProtoId.trim(),
          ...(familyId === undefined ? {} : { familyId: familyId.trim() }),
          ...(version === undefined ? {} : { version: version.trim() }),
          ...(title === undefined ? {} : { title }),
        },
        deps,
      );
      if (!res.ok) {
        return failureToMcpError(ctx, res.failure);
      }
      return okResult({
        ...res.value,
        path: isServerMode(ctx) ? `.studio/ai-prototypes/${res.value.protoId}` : res.value.path,
      });
    },
  },
];
