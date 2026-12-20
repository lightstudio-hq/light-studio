/**
 * `.lock` 的唯一形状源（docs/architecture/packages.md §5.2、docs/ARCHITECTURE.md §2 D-039、
 * docs/adr/0003）。
 *
 * 落点：D-052 把 `LockInfo` 列为跨包共享形状，只能从 `@psb/core-schema` 取；
 * `@psb/project-io` 继续在公开面 re-export 同名类型，调用方无需改 import。
 */

/**
 * `.lock` 的持有模式。缺省视为 `'process'`（D-039、ADR-0003 §1）。
 * - `process`：进程自己持锁，正常退出即释放；
 * - `session`：AI 会话/人工会话持锁，只有 `session end` 或人工 force-unlock 释放。
 */
export type LockMode = 'process' | 'session';

/**
 * `.lock` 的持有通道。缺省不补默认值，兼容旧版锁文件。
 * - `local`：本地独立进程持有（桌面端 / CLI）；
 * - `remote-http`：自托管服务端 `/api/mcp` 进程内远程会话持有。
 */
export type LockTransport = 'local' | 'remote-http';

/**
 * `.lock` 记录的完整形状（packages.md §5.2、ADR-0003）。
 *
 * 四个必填字段由 G2-11 规定；可选字段（mode / sessionId / task / clientName / transport）由 D-039 及
 * ADR-0109 规定。可选字段缺省不得补默认值写回磁盘——旧版本写的锁必须仍然可读。
 */
export interface LockInfo {
  pid: number;
  host: string;
  startedAt: string;
  appVersion: string;
  mode?: LockMode;
  sessionId?: string;
  task?: string;
  clientName?: string;
  transport?: LockTransport;
}
