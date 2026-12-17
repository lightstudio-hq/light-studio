/**
 * 「检查导出网站」的 Studio 服务适配（ADR-0090）。
 *
 * 与 export.ts 同款注入面；只调用 `@psb/skill-cli` 的 `checkExportedSite` 这一实现，
 * 不复制产物判定。同步直回、不取锁、不写盘。失败信封零加工透传。
 */
import {
  checkExportedSite,
  systemDeps,
  type CommandContext,
  type ExportSiteValue,
} from '@psb/skill-cli';

import { failureOf, type ServiceResult } from './state.js';

export interface ExportCheckOptions {
  readonly appVersion: string;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly productionStyleFamilyRoots?: readonly string[];
  readonly runtimeVendorRoots?: readonly string[];
}

export async function checkExportedSiteForStudio(
  root: string,
  options: ExportCheckOptions,
): Promise<ServiceResult<ExportSiteValue>> {
  const context: CommandContext = {
    cwd: process.cwd(),
    deps: systemDeps({
      appVersion: options.appVersion,
      now: options.now,
      newId: options.newId,
      ...(options.productionStyleFamilyRoots === undefined
        ? {}
        : { productionStyleFamilyRoots: options.productionStyleFamilyRoots }),
      ...(options.runtimeVendorRoots === undefined
        ? {}
        : { runtimeVendorRoots: options.runtimeVendorRoots }),
      stdout: () => {},
      stderr: () => {},
    }),
    json: true,
  };
  const outcome = await checkExportedSite(context, {
    global: { root, waitSeconds: 0, noCommit: true, quiet: true },
  });
  if (outcome.value !== undefined) return { ok: true, value: outcome.value as ExportSiteValue };
  return failureOf(outcome.failure ?? { errorKind: 'internal', params: { stage: 'check-export' } });
}
