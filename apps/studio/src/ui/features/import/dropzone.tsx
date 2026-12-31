/**
 * 拖拽导入区（Wave 6 / ADR-0028 D-148，任务书 S4）。
 *
 * 只在桌面壳里渲染：`window.psbDesktop` 不存在（浏览器 / Playwright）时返回
 * null，版面与既有 renderToStaticMarkup 测试不受影响。拖入的 File 经 preload
 * 的 `getPathForFile` 拿绝对路径，交给主进程 `importPaths` 校验（全部落在项目
 * 根内、收敛到**一个**来源目录）；通过后把目录回调给导入页——扫描与导入仍走
 * 既有 `importScan` / `importApply`（D-148：壳只转交路径，不读文件内容）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEvent, ReactElement } from 'react';

import { messages, useUiLanguage } from '../../app/messages.js';
import { useRuntimeContext } from '../../data/runtime-context.js';

export type DropFailureReason =
  | 'no-project'
  | 'outside-root'
  | 'expect-one-directory'
  | 'empty'
  | 'not-found'
  | 'symlink'
  | 'unsupported'
  | 'bridge';

type DropState =
  | Readonly<{ phase: 'idle' }>
  | Readonly<{ phase: 'hover' }>
  | Readonly<{ phase: 'busy' }>
  | Readonly<{
      phase: 'failed';
      reason: DropFailureReason;
    }>;

export interface DropZoneProps {
  /** 校验通过：把来源目录交给导入页（填输入框并触发既有扫描）。 */
  readonly onDirectory: (directory: string) => void;
}

export function DropZone(props: DropZoneProps): ReactElement | null {
  useUiLanguage();
  const { runtimeMode } = useRuntimeContext();
  const [state, setState] = useState<DropState>({ phase: 'idle' });
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const bridge = window.psbDesktop;
      if (bridge === undefined || busyRef.current) {
        return;
      }
      busyRef.current = true;
      setState({ phase: 'busy' });
      let paths: string[];
      try {
        paths = Array.from(event.dataTransfer.files, (file) => bridge.getPathForFile(file));
      } catch {
        busyRef.current = false;
        setState({ phase: 'failed', reason: 'bridge' });
        return;
      }
      void bridge
        .importPaths(paths)
        .then((result) => {
          if (!aliveRef.current) {
            return;
          }
          if (result.ok) {
            setState({ phase: 'idle' });
            props.onDirectory(result.directory);
          } else {
            setState({ phase: 'failed', reason: result.reason });
          }
        })
        .catch(() => {
          if (!aliveRef.current) {
            return;
          }
          setState({ phase: 'failed', reason: 'bridge' });
        })
        .finally(() => {
          busyRef.current = false;
        });
    },
    [props],
  );

  const handleOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setState({ phase: 'hover' });
  }, []);

  const handleLeave = useCallback(() => {
    setState({ phase: 'idle' });
  }, []);

  // 浏览器 / Node（renderToStaticMarkup）/ server 模式下没有壳的桥：整块不渲染。
  if (
    runtimeMode === 'server' ||
    typeof window === 'undefined' ||
    window.psbDesktop === undefined
  ) {
    return null;
  }

  const hint =
    state.phase === 'hover'
      ? messages.import.drop.hover
      : state.phase === 'busy'
        ? messages.import.drop.busy
        : messages.import.drop.hint;
  return (
    <div
      className="psb-dropzone"
      data-phase={state.phase}
      onDragOver={handleOver}
      onDragLeave={handleLeave}
      onDrop={handleDrop}
    >
      <p>{hint}</p>
      {state.phase === 'failed' ? (
        <p className="psb-dropzone-error" role="alert">
          {failureText(state.reason)}
        </p>
      ) : null}
    </div>
  );
}

/** 主进程的拒收原因码（kebab）→ 文案键（驼峰）的显式映射。 */
function failureText(reason: DropFailureReason): string {
  switch (reason) {
    case 'no-project':
      return messages.import.drop.failures.noProject;
    case 'outside-root':
      return messages.import.drop.failures.outsideRoot;
    case 'expect-one-directory':
      return messages.import.drop.failures.expectOneDirectory;
    case 'empty':
      return messages.import.drop.failures.empty;
    case 'not-found':
      return messages.import.drop.failures.notFound;
    case 'symlink':
      return messages.import.drop.failures.symlink;
    case 'unsupported':
      return messages.import.drop.failures.unsupported;
    case 'bridge':
      return messages.import.drop.failures.bridge;
  }
}
