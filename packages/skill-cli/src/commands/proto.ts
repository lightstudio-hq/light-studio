/**
 * `psb proto` 命令处理器（ADR-0113）：
 * - `psb proto init`：在 `.studio/ai-prototypes/<protoId>/` 创建原型骨架；
 * - `psb proto check`：四维规范审查，可选 `--auto-fix` 确定性无损修复与 `--visual` 视觉采样；
 * - `psb proto promote`：四步转正工厂（审计 -> `block.json` -> 双底色缩略图 -> `--dry-run` / 暂存 / 直写提交）；
 * - `psb proto clone-block`：从官方或项目已有板块复制一份到原型沙盒供二次定制。
 */

import type { PrototypeTargetPageKind } from '@psb/project-io';

import type { GlobalArgs, ProtoArgs } from '../args.js';
import {
  autoFixPrototype,
  checkPrototype,
  cloneBlockToPrototype,
  initPrototype,
  promotePrototype,
} from '../prototype/factory.js';
import { failed, succeeded, type CommandContext, type CommandOutcome } from '../types.js';

export interface RunProtoInput {
  readonly global: GlobalArgs;
  readonly proto: ProtoArgs;
}

export async function runProto(ctx: CommandContext, input: RunProtoInput): Promise<CommandOutcome> {
  const { global, proto } = input;
  const protoId = proto.id ?? '';

  switch (proto.action) {
    case 'init': {
      const res = await initPrototype(
        global.root,
        {
          id: protoId,
          title: proto.title ?? protoId,
          ...(proto.pageKinds === undefined
            ? {}
            : { targetPageKinds: proto.pageKinds as PrototypeTargetPageKind[] }),
          ...(proto.html === undefined ? {} : { html: proto.html }),
          ...(proto.css === undefined ? {} : { css: proto.css }),
          ...(proto.script === undefined ? {} : { script: proto.script }),
        },
        ctx.deps,
      );
      if (!res.ok) {
        return failed(res.failure);
      }
      if (!global.quiet) {
        ctx.deps.stderr(`psb: 已创建原型 ${res.value.manifest.id}（${res.value.path}）\n`);
      }
      return succeeded({
        action: 'init',
        protoId: res.value.manifest.id,
        path: res.value.path,
        manifest: res.value.manifest,
        files: Object.keys(res.value.files).sort(),
      });
    }

    case 'check': {
      let autoFixed = false;
      let fixedReasons: readonly string[] = [];
      if (proto.autoFix === true) {
        const fixedRes = await autoFixPrototype(global.root, protoId, ctx.deps);
        if (!fixedRes.ok) {
          return failed(fixedRes.failure);
        }
        autoFixed = fixedRes.value.fixesApplied.length > 0;
        fixedReasons = fixedRes.value.fixesApplied;
        if (proto.visual !== true) {
          const report = fixedRes.value.report;
          if (!global.quiet) {
            ctx.deps.stderr(
              `psb: proto check ${protoId} -> ${report.verdict}（errors=${String(report.errorCount)}, warnings=${String(report.warningCount)}）\n`,
            );
          }
          return succeeded({
            action: 'check',
            protoId,
            autoFixed,
            fixedReasons,
            report,
          });
        }
      }

      const checked = await checkPrototype(
        global.root,
        protoId,
        ctx.deps,
        proto.visual === true && ctx.deps.visualCaptureProvider !== undefined
          ? { visualCaptureProvider: ctx.deps.visualCaptureProvider }
          : undefined,
      );
      if (!checked.ok) {
        return failed(checked.failure);
      }
      if (!global.quiet) {
        ctx.deps.stderr(
          `psb: proto check ${protoId} -> ${checked.value.verdict}（errors=${String(checked.value.errorCount)}, warnings=${String(checked.value.warningCount)}）\n`,
        );
      }
      return succeeded({
        action: 'check',
        protoId,
        autoFixed,
        fixedReasons,
        report: checked.value,
      });
    }

    case 'promote': {
      const promoted = await promotePrototype(
        global.root,
        {
          protoId,
          ...(proto.blockId === undefined ? {} : { blockId: proto.blockId }),
          ...(proto.version === undefined ? {} : { version: proto.version }),
          ...(proto.addToPageId === undefined ? {} : { addToPageId: proto.addToPageId }),
          dryRun: proto.dryRun === true,
          noCommit: global.noCommit,
          ...(global.session === undefined ? {} : { sessionId: global.session }),
        },
        ctx.deps,
      );
      if (!promoted.ok) {
        return failed(promoted.failure);
      }
      if (!global.quiet) {
        ctx.deps.stderr(
          `psb: proto promote ${protoId} -> ${promoted.value.mode}（${promoted.value.targetDir}）\n`,
        );
      }
      return succeeded({
        action: 'promote',
        ...promoted.value,
      });
    }

    case 'clone-block': {
      const cloned = await cloneBlockToPrototype(
        global.root,
        {
          fromBlockId: proto.fromBlockId ?? '',
          newProtoId: protoId,
          ...(proto.familyId === undefined ? {} : { familyId: proto.familyId }),
          ...(proto.version === undefined ? {} : { version: proto.version }),
          ...(proto.title === undefined ? {} : { title: proto.title }),
        },
        ctx.deps,
      );
      if (!cloned.ok) {
        return failed(cloned.failure);
      }
      if (!global.quiet) {
        ctx.deps.stderr(
          `psb: 已克隆 ${cloned.value.fromBlockId}@${cloned.value.version} -> ${cloned.value.protoId}\n`,
        );
      }
      return succeeded({
        action: 'clone-block',
        ...cloned.value,
      });
    }
  }
}
