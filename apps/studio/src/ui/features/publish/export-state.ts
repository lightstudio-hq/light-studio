/**
 * 「导出 zip」的纯状态机（studio-http.md §3 /api/export 行，ADR-0050 §2.2 UI 挂点）。
 *
 * 与 publish-state.ts 分文件的理由：导出是同步直回（无 taskId、无 SSE 事件帧），
 * 状态只有五帧；硬塞进发布状态机会把「任务流」与「同步直回」两种形状搅在一起。
 * `dist-missing` 单列一帧：界面要按它给「先构建再导出」的行内提示与构建入口，
 * 其余失败帧只显示按 errorKind 查表的句子（failureText 与发布共用一张表）。
 * `reason` 是 precondition 失败的原因键（ADR-0085：invalid-state = 产物过期），
 * 随帧带出供 `failureText` 按 `precondition:<reason>` 查表。
 */
import type { ExportSiteCheckPayload } from '../../data/types.js';

export const CLOUDFLARE_DIRECT_UPLOAD_MAX_FILES = 1000;

/** POST /api/export 的信封 → 导出状态；成功帧带文件名（toast 用）与绝对路径（reveal 用）及可选体量摘要。 */
export type ExportState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running' }>
  | Readonly<{
      status: 'done';
      fileName: string;
      outPath: string;
      files?: number;
      bytes?: number;
    }>
  | Readonly<{ status: 'dist-missing' }>
  | Readonly<{ status: 'failed'; errorKind: string; reason?: string }>;

export const initialExportState: ExportState = { status: 'idle' };

/**
 * 导出结果归帧：`precondition / dist-missing` 识别为「还没构建产物」，其余
 * errorKind 原样进 failed（未知归 internal，与服务端信封纪律一致）。
 * `out` 是绝对路径——文件名取尾段，Windows 反斜杠与 zip/HTTP 侧的正斜杠都认。
 */
export function exportStateFromResult(result: {
  readonly ok: boolean;
  readonly errorKind?: string;
  readonly precondition?: Readonly<{ reason: string }>;
  readonly value?: Readonly<{ out?: string; files?: number; bytes?: number }>;
}): ExportState {
  if (result.ok) {
    const out = result.value?.out ?? '';
    const fileName = out.replaceAll('\\', '/').split('/').pop() ?? '';
    const files = result.value?.files;
    const bytes = result.value?.bytes;
    return {
      status: 'done',
      fileName,
      outPath: out,
      ...(typeof files === 'number' ? { files } : {}),
      ...(typeof bytes === 'number' ? { bytes } : {}),
    };
  }
  if (result.errorKind === 'precondition' && result.precondition?.reason === 'dist-missing') {
    return { status: 'dist-missing' };
  }
  return {
    status: 'failed',
    errorKind: result.errorKind ?? 'internal',
    ...(result.precondition?.reason === undefined ? {} : { reason: result.precondition.reason }),
  };
}

/** 「检查导出网站」的帧；与导出分开，避免把检查结果误当成 zip 产物。 */
export type CheckExportState =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'running' }>
  | Readonly<{ status: 'done'; value: ExportSiteCheckPayload }>
  | Readonly<{ status: 'dist-missing' }>
  | Readonly<{ status: 'failed'; errorKind: string; reason?: string }>;

export const initialCheckExportState: CheckExportState = { status: 'idle' };

export function checkExportStateFromResult(result: {
  readonly ok: boolean;
  readonly errorKind?: string;
  readonly precondition?: Readonly<{ reason: string }>;
  readonly value?: ExportSiteCheckPayload;
}): CheckExportState {
  if (result.ok && result.value !== undefined) return { status: 'done', value: result.value };
  if (result.errorKind === 'precondition' && result.precondition?.reason === 'dist-missing')
    return { status: 'dist-missing' };
  return {
    status: 'failed',
    errorKind: result.errorKind ?? 'internal',
    ...(result.precondition?.reason === undefined ? {} : { reason: result.precondition.reason }),
  };
}
