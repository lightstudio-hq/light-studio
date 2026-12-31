/**
 * 发布面板（B1 S5）：自检 → 确认 → 进行中 → 成功 / 失败五段展示。
 *
 * 纯 props 驱动 + renderToStaticMarkup；确认框内容单独调 `PublishConfirmContent`
 * （Portal 内容不进 SSR）。状态判定的权威仍是服务端，这里只锁「界面不让用户
 * 绕过阻塞、不让重复发布、失败不抹掉上一次成功记录」。
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatDateTime } from '../../../../packages/ui-kit/src/index.js';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  PublishConfirmContent,
  PublishPanelView,
} from '../../../../apps/studio/src/ui/features/publish/PublishPanel.js';
import type { PublishPanelViewProps } from '../../../../apps/studio/src/ui/features/publish/PublishPanel.js';
import {
  canPublish,
  computePublishStepStates,
  diagnosticsForPage,
  failureText,
  filePathForTarget,
  initialPrecheck,
  initialPublishAction,
  initialRecord,
  precheckFromPayload,
  recordFromResult,
  reducePublishEvent,
  rollbackFailureText,
  rollbackStateFromResult,
  targetHash,
} from '../../../../apps/studio/src/ui/features/publish/publish-state.js';
import type { BlockingItem } from '../../../../apps/studio/src/ui/features/publish/publish-state.js';
import { setUiLanguage, zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import {
  checkExportStateFromResult,
  exportStateFromResult,
  initialCheckExportState,
  initialExportState,
} from '../../../../apps/studio/src/ui/features/publish/export-state.js';

const TEXT = zhCNMessages.publish;
const EXPORT_TEXT = zhCNMessages.preview;

const OK_RECORD = {
  publishId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
  buildId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
  publishedAt: '2026-10-18T00:00:00.000Z',
  previousPublishId: '01JD8Q2W3X4Y5Z6A7B8C9DP000',
  manifestDigest: 'ab'.repeat(32),
  blocking: [] as readonly {
    code: string;
    pageId: string;
    target: string;
    decision: string;
    origin: string;
  }[],
  excluded: [] as readonly { kind: string; id: string; code: string }[],
};

const WORK_BLOCKER: BlockingItem = {
  code: 'work.title_too_long',
  target: 'work:W1',
  targetKind: 'work',
  targetId: 'W1',
  message: '作品标题超过 20 个字。',
  evidencePath: 'content/works/W1.md',
};

const FILE_BLOCKER: BlockingItem = {
  code: 'template.missing_layout',
  target: 'artifact:templates/user-xx/template.json',
  targetKind: 'artifact',
  targetId: 'templates/user-xx/template.json',
  message: '模板没有「home」页面版式。',
  evidencePath: 'templates/user-xx/template.json',
};

function viewProps(overrides: Partial<PublishPanelViewProps> = {}): PublishPanelViewProps {
  return {
    buildId: '01JD8Q2W3X4Y5Z6A7B8C9DB001',
    siteName: '典型样本',
    locale: 'zh-CN',
    precheck: { status: 'ready', errors: 0, warnings: 0, blocking: [], pending: [] },
    action: initialPublishAction,
    record: initialRecord,
    confirmOpen: false,
    canReveal: false,
    copiedPath: null,
    exportState: initialExportState,
    exportToast: null,
    checkExport: initialCheckExportState,
    onCheckExport: () => undefined,
    onOpenConfirm: () => undefined,
    onCancelConfirm: () => undefined,
    onConfirmPublish: () => undefined,
    onRecheck: () => undefined,
    onExport: () => undefined,
    onBuild: () => undefined,
    onOpenTarget: () => undefined,
    onCopyPath: () => undefined,
    onRevealPath: () => undefined,
    ...overrides,
  };
}

function html(props: PublishPanelViewProps): string {
  return renderToStaticMarkup(createElement(PublishPanelView, props));
}

function buttonTag(out: string, testId: string): string {
  const match = new RegExp(`<button[^>]*data-testid="${testId}"[^>]*>`, 'u').exec(out);
  if (match === null) {
    throw new Error(`找不到按钮：${testId}`);
  }
  return match[0];
}

describe('S5 发布按钮的可用性', () => {
  it('自检通过且无阻塞：发布按钮可点，点的是「打开确认框」而不是直接发布', () => {
    const out = html(viewProps());
    expect(out).toContain('data-testid="publish-button"');
    expect(buttonTag(out, 'publish-button')).not.toContain('disabled');
    expect(out).toContain(TEXT.publish);
  });

  it('有阻塞：按钮禁用，阻塞项列出 code / 目标 / 可读文案与「去处理」', () => {
    const out = html(
      viewProps({
        precheck: {
          status: 'ready',
          errors: 1,
          warnings: 0,
          blocking: [WORK_BLOCKER],
          pending: [],
        },
      }),
    );
    expect(buttonTag(out, 'publish-button')).toContain('disabled');
    expect(out).toContain('data-testid="publish-blocking-list"');
    expect(out).toContain(WORK_BLOCKER.code);
    expect(out).toContain(WORK_BLOCKER.target);
    expect(out).toContain(WORK_BLOCKER.message);
    expect(out).toContain(TEXT.openTarget);
  });

  it('自检加载中 / 失败：按钮都禁用；失败态可以重新检查', () => {
    expect(
      buttonTag(html(viewProps({ precheck: { status: 'loading' } })), 'publish-button'),
    ).toContain('disabled');
    const failed = html(viewProps({ precheck: { status: 'failed', errorKind: 'env' } }));
    expect(buttonTag(failed, 'publish-button')).toContain('disabled');
    expect(failed).toContain('data-testid="publish-recheck"');
  });

  it('进行中：按钮禁用、显示进度条与阶段，且没有取消入口', () => {
    const out = html(
      viewProps({ action: { status: 'running', phase: 'write', done: 1, total: 2 } }),
    );
    expect(buttonTag(out, 'publish-button')).toContain('disabled');
    expect(out).toContain('data-testid="publish-progress"');
    expect(out).toContain(TEXT.runningHint);
    expect(out).not.toContain('取消发布');
    expect(out).not.toContain('>取消<');
  });
});

describe('S5 文件级阻断项', () => {
  it('给「复制路径」；无桌面桥时不给「在文件夹中显示」，有桥才给', () => {
    const withoutBridge = html(
      viewProps({
        precheck: {
          status: 'ready',
          errors: 1,
          warnings: 0,
          blocking: [FILE_BLOCKER],
          pending: [],
        },
      }),
    );
    expect(withoutBridge).toContain(TEXT.copyPath);
    expect(withoutBridge).not.toContain(TEXT.revealPath);

    const withBridge = html(
      viewProps({
        canReveal: true,
        precheck: {
          status: 'ready',
          errors: 1,
          warnings: 0,
          blocking: [FILE_BLOCKER],
          pending: [],
        },
      }),
    );
    expect(withBridge).toContain(TEXT.revealPath);
  });

  it('复制成功后用 Toast 回显路径（polite，不抢焦点）', () => {
    const out = html(viewProps({ copiedPath: 'templates/user-xx/template.json' }));
    expect(out).toContain(TEXT.copiedPath.replace('{path}', 'templates/user-xx/template.json'));
    expect(out).toContain('data-psb="toast"');
    expect(out).toContain('aria-live="polite"');
    expect(out).not.toContain('data-psb="toast" tabindex');
  });
});

describe('S5 确认框', () => {
  it('写清站点名、输出目录、覆盖哪次发布与不可撤回', () => {
    const out = renderToStaticMarkup(
      createElement(PublishConfirmContent, {
        siteName: '典型样本',
        locale: 'zh-CN',
        record: { status: 'ready', record: OK_RECORD },
      }),
    );
    expect(out).toContain('典型样本');
    expect(out).toContain('dist/zh-CN/');
    expect(out).toContain(OK_RECORD.publishId);
    expect(out).toContain(formatDateTime(OK_RECORD.publishedAt, { seconds: true }));
    expect(out).not.toContain('T00:00:00.000Z');
    expect(out).toContain(TEXT.irreversible);
  });

  it('首次发布明确写「尚无发布」', () => {
    const out = renderToStaticMarkup(
      createElement(PublishConfirmContent, {
        siteName: '典型样本',
        locale: 'zh-CN',
        record: { status: 'missing' },
      }),
    );
    expect(out).toContain(TEXT.confirmFirst);
  });
});

describe('S5 成功与失败', () => {
  it('成功卡：发布号 / 时间 / 上一次 / 输出目录；无桥时不显示「在文件夹中显示」', () => {
    const out = html(
      viewProps({
        action: { status: 'done' },
        record: { status: 'ready', record: OK_RECORD },
      }),
    );
    expect(out).toContain('data-testid="publish-success"');
    expect(out).toContain(OK_RECORD.publishId);
    expect(out).toContain(formatDateTime(OK_RECORD.publishedAt, { seconds: true }));
    expect(out).not.toContain('T00:00:00.000Z');
    expect(out).toContain(OK_RECORD.previousPublishId);
    expect(out).toContain('dist/zh-CN/');
    expect(out).not.toContain(TEXT.revealFolder);
    // 成功卡已给出同一组事实，记录块不再重复一遍。
    expect(out).not.toContain('data-testid="publish-record"');
  });

  it('成功卡在有桌面桥时给「在文件夹中显示」', () => {
    const out = html(
      viewProps({
        canReveal: true,
        action: { status: 'done' },
        record: { status: 'ready', record: OK_RECORD },
      }),
    );
    expect(out).toContain(TEXT.revealFolder);
  });

  it('失败：显示失败文案，上一次成功记录仍在', () => {
    const out = html(
      viewProps({
        action: { status: 'failed', errorKind: 'locked' },
        record: { status: 'ready', record: OK_RECORD },
      }),
    );
    expect(out).toContain('data-testid="publish-failure"');
    expect(out).toContain(TEXT.failures['locked']);
    expect(out).toContain('data-testid="publish-record"');
    expect(out).toContain(OK_RECORD.publishId);
  });

  it('已移除第 3 步折叠冗余说明区', () => {
    const out = html(viewProps());
    expect(out).not.toContain(TEXT.nextHeading);
  });
});

describe('导出 zip（ADR-0050）', () => {
  it('按钮常驻：data-psb="export-zip"，空闲可点，导出中禁用并显示「正在导出…」', () => {
    const idle = html(viewProps());
    expect(idle).toContain('data-psb="export-zip"');
    expect(idle).toContain(`>${EXPORT_TEXT.exportZip}</button>`);
    expect(idle).not.toContain(EXPORT_TEXT.exportNeedBuild);

    const running = html(viewProps({ exportState: { status: 'running' } }));
    expect(running).toContain(EXPORT_TEXT.exporting);
    expect(buttonTag(running, 'export-zip')).toContain('disabled');
  });

  it('dist-missing：行内提示指向第 2 步正式发布 + 立即发布入口；失败帧按 errorKind 查表', () => {
    const missing = html(viewProps({ exportState: { status: 'dist-missing' } }));
    expect(missing).toContain('data-testid="export-dist-missing"');
    expect(missing).toContain(EXPORT_TEXT.exportNeedBuild);
    expect(missing).toContain('立即正式发布');

    const checkStale = html(
      viewProps({
        checkExport: {
          status: 'done',
          value: {
            status: 'stale',
            dist: 'dist',
            artifacts: [],
            findings: [],
            counts: {
              pages: 1,
              checkedReferences: 2,
              externalSkipped: 0,
              anchorSkipped: 0,
              specialSkipped: 0,
              problems: 1,
            },
          },
        },
      }),
    );
    expect(checkStale).toContain('data-testid="check-export-republish"');

    const failed = html(viewProps({ exportState: { status: 'failed', errorKind: 'env' } }));
    expect(failed).toContain('data-testid="export-failure"');
    expect(failed).toContain(TEXT.failures['env']);
  });

  it('成功：toast 报「已导出到 <文件名>」；「在文件夹中显示」只在有壳桥时渲染', () => {
    const doneState = {
      status: 'done' as const,
      fileName: 'site-20261026-120000.zip',
      outPath: 'C:/p/exports/site-20261026-120000.zip',
    };
    const browser = html(viewProps({ exportState: doneState, exportToast: doneState.fileName }));
    expect(browser).toContain('已导出到 site-20261026-120000.zip');
    expect(browser).not.toContain('data-psb="export-reveal"');

    const shell = html(
      viewProps({ canReveal: true, exportState: doneState, exportToast: doneState.fileName }),
    );
    expect(shell).toContain('data-psb="export-reveal"');
    expect(shell).toContain(TEXT.revealFolder);
  });

  it('exportStateFromResult：dist-missing 单列，文件名跨分隔符取尾段，未知归 internal', () => {
    expect(
      exportStateFromResult({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'dist-missing' },
      }),
    ).toEqual({ status: 'dist-missing' });
    expect(
      exportStateFromResult({ ok: true, value: { out: 'C:\\p\\exports\\site-a.zip' } }),
    ).toEqual({ status: 'done', fileName: 'site-a.zip', outPath: 'C:\\p\\exports\\site-a.zip' });
    expect(exportStateFromResult({ ok: true, value: { out: '/tmp/exports/site-b.zip' } })).toEqual({
      status: 'done',
      fileName: 'site-b.zip',
      outPath: '/tmp/exports/site-b.zip',
    });
    expect(
      exportStateFromResult({
        ok: true,
        value: { out: '/tmp/exports/site-c.zip', files: 120, bytes: 1024 * 1024 },
      }),
    ).toEqual({
      status: 'done',
      fileName: 'site-c.zip',
      outPath: '/tmp/exports/site-c.zip',
      files: 120,
      bytes: 1024 * 1024,
    });
    expect(exportStateFromResult({ ok: false, errorKind: 'locked' })).toEqual({
      status: 'failed',
      errorKind: 'locked',
    });
    expect(exportStateFromResult({ ok: false })).toEqual({
      status: 'failed',
      errorKind: 'internal',
    });
    expect(initialExportState).toEqual({ status: 'idle' });
  });

  it('checkExportStateFromResult：缺产物单列一帧，成功帧带完整报告', () => {
    expect(
      checkExportStateFromResult({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'dist-missing' },
      }),
    ).toEqual({
      status: 'dist-missing',
    });
    expect(checkExportStateFromResult({ ok: false })).toEqual({
      status: 'failed',
      errorKind: 'internal',
    });
    expect(initialCheckExportState).toEqual({ status: 'idle' });
  });
});

describe('S5 纯状态机', () => {
  it('canPublish：只有自检通过且无阻塞、且不在发布中才为真', () => {
    expect(
      canPublish(
        { status: 'ready', errors: 0, warnings: 1, blocking: [], pending: [] },
        initialPublishAction,
      ),
    ).toBe(true);
    expect(
      canPublish(
        { status: 'ready', errors: 1, warnings: 0, blocking: [WORK_BLOCKER], pending: [] },
        initialPublishAction,
      ),
    ).toBe(false);
    expect(canPublish({ status: 'loading' }, initialPublishAction)).toBe(false);
    expect(
      canPublish(
        { status: 'ready', errors: 0, warnings: 0, blocking: [], pending: [] },
        { status: 'running', phase: 'queued', done: 0, total: 1 },
      ),
    ).toBe(false);
  });

  it('precheckFromPayload：阻塞项带 kind/id/可读文案/证据路径', () => {
    const state = precheckFromPayload({
      report: {
        diagnostics: [
          {
            code: 'work.title_too_long',
            severity: 'error',
            params: { entityKind: 'work', entityId: 'W1', length: 25, max: 20 },
            target: { kind: 'work', id: 'W1' },
            evidence: { path: 'content/works/W1.md' },
          },
          {
            code: 'work.series_single_member',
            severity: 'warning',
            params: { workId: 'W2', memberCount: 1 },
            target: { kind: 'work', id: 'W2' },
          },
        ],
      },
      conclusions: [],
    });
    expect(state.status === 'ready' && state.errors).toBe(1);
    expect(state.status === 'ready' && state.warnings).toBe(1);
    const item = state.status === 'ready' ? state.blocking[0] : undefined;
    expect(item).toMatchObject({
      code: 'work.title_too_long',
      target: 'work:W1',
      targetKind: 'work',
      targetId: 'W1',
      evidencePath: 'content/works/W1.md',
    });
    expect(item?.message).not.toBe('work.title_too_long');
    expect((item?.message.length ?? 0) > 0).toBe(true);
  });

  it('targetHash：实体目标能跳到对应编辑器，文件级目标返回 null', () => {
    expect(targetHash('work', 'W1')).toBe('#/works/W1');
    expect(targetHash('page', 'P1')).toBe('#/pages/P1');
    expect(targetHash('module', 'P1#2')).toBe('#/pages/P1');
    expect(targetHash('collection', 'C1')).toBe('#/collections');
    expect(targetHash('asset', 'A1')).toBe('#/media');
    expect(targetHash('project', 'project.json')).toBeNull();
    expect(targetHash('artifact', 'dist/x.html')).toBeNull();
  });

  it('filePathForTarget：优先 evidence，项目级回退 project.json，实体无证据返回 null', () => {
    expect(filePathForTarget('project', 'project.json')).toBe('project.json');
    expect(filePathForTarget('artifact', 'templates/x/template.json')).toBe(
      'templates/x/template.json',
    );
    expect(filePathForTarget('work', 'W1', 'content/works/W1.md')).toBe('content/works/W1.md');
    expect(filePathForTarget('work', 'W1')).toBeNull();
  });

  it('事件按 taskId 认领；not-found 归「还没发布过」', () => {
    const progressed = reducePublishEvent(initialPublishAction, 'task-A', {
      type: 'task.progress',
      taskId: 'task-B',
      phase: 'write',
      done: 1,
      total: 1,
    });
    expect(progressed).toBe(initialPublishAction);

    const failed = reducePublishEvent(
      { status: 'running', phase: 'write', done: 1, total: 1 },
      'task-A',
      { type: 'task.done', taskId: 'task-A', ok: false, errorKind: 'diagnostics' },
    );
    expect(failed).toEqual({ status: 'failed', errorKind: 'diagnostics' });

    expect(
      recordFromResult({
        ok: false,
        errorKind: 'precondition',
        precondition: { reason: 'not-found' },
      }),
    ).toEqual({ status: 'missing' });
    expect(failureText('locked')).toBe(TEXT.failures['locked']);
    expect(initialPrecheck).toEqual({ status: 'idle' });
  });
});

describe('阻塞留档的 origin 文案（ADR-0054 §2.2-5）', () => {
  const ARCHIVE_RECORD = {
    ...OK_RECORD,
    blocking: [
      {
        code: 'work.series_single_member',
        pageId: '01JD8Q2W3X4Y5Z6A7B8C9DW005',
        target: 'work',
        decision: 'exclude',
        origin: 'rule',
      },
      {
        code: '',
        pageId: '01JD8Q2W3X4Y5Z6A7B8C9DW002',
        target: 'work',
        decision: 'exclude',
        origin: 'user',
      },
    ],
  };

  it('rule 条目说清「系统挡下」（曾公开 + 组照只剩一张），不落进用户句式', () => {
    const out = html(viewProps({ record: { status: 'ready', record: ARCHIVE_RECORD } }));
    expect(out).toContain('data-testid="publish-blocking-archive"');
    expect(out).toContain(TEXT.decisionRule);
    expect(out).toContain(TEXT.blockingArchiveHeading.replace('{count}', '2'));
  });

  it('user 条目维持既有「决定：{decision}」文案', () => {
    const out = html(viewProps({ record: { status: 'ready', record: ARCHIVE_RECORD } }));
    expect(out).toContain(TEXT.decisionExclude.replace('{decision}', 'exclude'));
  });
});

describe('W12 S11 发布面板按页过滤（publish-state）', () => {
  it('diagnosticsForPage：page 同 id 与本页 module 目标（<pageId>#<n>）都算本页，其余不算', () => {
    const items = [
      {
        severity: 'warning' as const,
        code: 'page.catalog_target_missing',
        targetKind: 'module',
        targetId: 'P9#0',
        message: 'x',
      },
      {
        severity: 'error' as const,
        code: 'address.duplicate',
        targetKind: 'page',
        targetId: 'P9',
        message: 'y',
      },
      {
        severity: 'error' as const,
        code: 'work.cover_not_in_members',
        targetKind: 'work',
        targetId: 'W1',
        message: 'z',
      },
      {
        severity: 'warning' as const,
        code: 'page.catalog_target_missing',
        targetKind: 'module',
        targetId: 'P8#2',
        message: 'w',
      },
    ];
    expect(diagnosticsForPage(items, 'P9').map((item) => item.targetId)).toEqual(['P9#0', 'P9']);
  });

  it('precheckFromPayload：warning 也进 pending（按页过滤的数据源），blocking 仍只收 error', () => {
    const state = precheckFromPayload({
      report: {
        diagnostics: [
          {
            code: 'page.catalog_target_missing',
            severity: 'warning',
            params: { pageId: 'P9', moduleIndex: 0, entryIndex: 0, entryTitle: '占位' },
            target: { kind: 'module', id: 'P9#0' },
          },
        ],
      },
      conclusions: [],
    });
    if (state.status !== 'ready') {
      throw new Error('应为 ready');
    }
    expect(state.errors).toBe(0);
    expect(state.warnings).toBe(1);
    expect(state.blocking).toEqual([]);
    expect(state.pending.length).toBe(1);
    expect(state.pending[0]?.severity).toBe('warning');
  });
});

describe('阶段 6 三步发布层次与自托管版本回切', () => {
  it('PublishPanelView 呈现「发布前检查 → 正式发布 → 检查并导出 ZIP」三步分区', () => {
    const out = html(viewProps());
    expect(out).toContain('data-psb="publish-step-check"');
    expect(out).toContain('data-psb="publish-step-release"');
    expect(out).toContain('data-psb="publish-step-export"');
    expect(out).toContain('发布前检查');
    expect(out).toContain('正式发布');
    expect(out).toContain('检查并导出 ZIP');
  });

  it('desktop 模式不渲染回切面板；server 模式隐藏 export-reveal 并渲染线上版本回切面板', () => {
    const desktopOut = html(viewProps({ isServerMode: false }));
    expect(desktopOut).not.toContain('data-psb="publish-rollback-panel"');

    const serverOut = html(
      viewProps({
        isServerMode: true,
        canReveal: false,
        record: { status: 'ready', record: OK_RECORD },
        exportState: {
          status: 'done',
          fileName: 'site.zip',
          outPath: '/srv/psb/project/exports/site.zip',
        },
        rollbackState: {
          status: 'done',
          result: {
            publishId: '01JD8Q2W3X4Y5Z6A7B8C9DP000',
            previousPublishId: '01JD8Q2W3X4Y5Z6A7B8C9DP001',
            rolledBackAt: '2026-10-18T01:00:00.000Z',
            retainedReleases: ['01JD8Q2W3X4Y5Z6A7B8C9DP000', '01JD8Q2W3X4Y5Z6A7B8C9DP001'],
          },
        },
      }),
    );
    expect(serverOut).not.toContain('data-psb="export-reveal"');
    expect(serverOut).not.toContain('data-psb="export-zip"');
    expect(serverOut).toContain('data-psb="publish-rollback-panel"');
    expect(serverOut).toContain('data-psb="publish-rollback-btn"');
    expect(serverOut).toContain('切回上一发布版本');
    expect(serverOut).toContain('data-psb="publish-rollback-result"');
    expect(serverOut).toContain('data-psb="publish-retained-releases"');
    expect(serverOut).toContain('已保留版本：2 个');
  });

  it('rollbackStateFromResult 与 rollbackFailureText 覆盖 locked 与全部前置错误码', () => {
    expect(
      rollbackStateFromResult({
        ok: false,
        errorKind: 'locked',
        precondition: { reason: 'publish-in-progress' },
      }),
    ).toEqual({ status: 'failed', errorKind: 'locked', reason: 'publish-in-progress' });

    const out = html(
      viewProps({
        isServerMode: true,
        rollbackState: {
          status: 'failed',
          errorKind: 'precondition',
          reason: 'no-previous-release',
        },
      }),
    );
    expect(out).toContain('data-psb="publish-rollback-failure"');
    expect(out).toContain(rollbackFailureText('precondition', 'no-previous-release'));

    expect(rollbackFailureText('locked')).toContain('写入');
    expect(rollbackFailureText('precondition', 'web-root-not-configured')).toContain(
      '线上站点目录',
    );
    expect(rollbackFailureText('precondition', 'release-not-found')).toContain(
      '找不到目标发布版本',
    );
    expect(rollbackFailureText('precondition', 'release-corrupt')).toContain('完整性校验未通过');
  });
});

describe('U5 三段式发布轨道与 K=3 历史版本展示', () => {
  it('展示 1/2/3 步骤区与中立未检查态，不在初始状态抢跑错误横幅', () => {
    const out = html(
      viewProps({
        precheck: initialPrecheck,
        canReveal: true,
        projectRoot: 'E:/demo/site',
      }),
    );
    expect(out).toContain('data-psb="publish-step-check"');
    expect(out).toContain('data-psb="publish-step-release"');
    expect(out).toContain('data-psb="publish-step-export"');
    expect(out).toContain('data-step-state="active"');
    expect(out).toContain('data-step-state="upcoming"');
    expect(out).toContain('class="pub-step-connector"');
    expect(out).toContain('data-psb="publish-precheck-idle"');
    expect(out).toContain('data-psb="publish-copy-dist"');
    expect(out).toContain('data-psb="publish-reveal-dist"');
    expect(out).toContain('E:/demo/site/dist/zh-CN');

    const progressedOut = html(viewProps({ record: { status: 'ready', record: OK_RECORD } }));
    expect(progressedOut).toContain('data-step-state="done"');
    expect(progressedOut).toContain('data-step-state="active"');
  });

  it('server 模式在未执行回切前即列出最多 K=3 历史版本并高亮当前线上版本', () => {
    const out = html(
      viewProps({
        isServerMode: true,
        releases: {
          configured: true,
          currentPublishId: 'PUB_003',
          releases: [
            {
              publishId: 'PUB_003',
              publishedAt: '2026-12-09T12:00:00Z',
              locales: ['zh-CN'],
              primaryLocale: 'zh-CN',
            },
            {
              publishId: 'PUB_002',
              publishedAt: '2026-12-08T12:00:00Z',
              locales: ['zh-CN'],
              primaryLocale: 'zh-CN',
            },
            {
              publishId: 'PUB_001',
              publishedAt: '2026-12-07T12:00:00Z',
              locales: ['zh-CN'],
              primaryLocale: 'zh-CN',
            },
          ],
        },
      }),
    );
    expect(out).toContain('data-psb="publish-retained-releases"');
    expect(out).toContain('PUB_003');
    expect(out).toContain('PUB_002');
    expect(out).toContain('PUB_001');
    expect(out.match(/data-psb="publish-rollback-target"/gu)).toHaveLength(2);
  });

  it('readOnly 锁激活时禁用发布与回切按钮，并正确插值发布进行中按钮文案', () => {
    const lockedOut = html(
      viewProps({
        readOnly: true,
        isServerMode: true,
      }),
    );
    expect(buttonTag(lockedOut, 'publish-button')).toContain('disabled');
    expect(buttonTag(lockedOut, 'publish-rollback-btn')).toContain('disabled');

    const runningOut = html(
      viewProps({
        action: { status: 'running', phase: 'write', done: 1, total: 4 },
      }),
    );
    expect(runningOut).toContain(TEXT.phaseLabels.write);
    expect(runningOut).toContain('1/4');
    expect(runningOut).not.toContain('{phase}');
  });

  it('导出完成区在 1,000 文件以内提供拖拽上传入口，超过 1,000 文件改为提醒走 AI 或 CLI', () => {
    const underLimit = html(
      viewProps({
        canReveal: true,
        exportState: {
          status: 'done',
          fileName: 'small.zip',
          outPath: 'C:/exports/small.zip',
          files: 320,
          bytes: 2 * 1024 * 1024,
        },
      }),
    );
    expect(underLimit).toContain('data-psb="export-deploy-guide"');
    expect(underLimit).toContain('data-psb="export-drop-cloudflare"');
    expect(underLimit).toContain('data-psb="export-drop-netlify"');
    expect(underLimit).toContain('data-psb="export-open-ai-hub"');
    expect(underLimit).not.toContain('data-psb="export-direct-upload-warning"');

    const overLimit = html(
      viewProps({
        canReveal: true,
        exportState: {
          status: 'done',
          fileName: 'flagship.zip',
          outPath: 'C:/exports/flagship.zip',
          files: 1359,
          bytes: 60 * 1024 * 1024,
        },
      }),
    );
    expect(overLimit).toContain('data-psb="export-deploy-guide"');
    expect(overLimit).toContain('data-psb="export-direct-upload-warning"');
    expect(overLimit).toContain('data-psb="export-open-ai-hub"');
    expect(overLimit).not.toContain('data-psb="export-drop-cloudflare"');
    expect(overLimit).not.toContain('data-psb="export-drop-netlify"');
  });

  it('导出 ZIP 遇到产物过期（invalid-state）时渲染「立即正式发布」按钮并把第 2/3 步步骤轴标为 warning', () => {
    const staleExport = html(
      viewProps({
        exportState: {
          status: 'failed',
          errorKind: 'precondition',
          reason: 'invalid-state',
        },
      }),
    );
    expect(staleExport).toContain('data-testid="export-failure"');
    expect(staleExport).toContain('data-testid="export-stale-republish"');
    expect(staleExport).toContain('立即正式发布');
    expect(
      computePublishStepStates({
        precheck: { status: 'ready', errors: 0, warnings: 0, blocking: [], pending: [] },
        action: initialPublishAction,
        record: { status: 'ready', record: OK_RECORD },
        exportState: { status: 'failed', errorKind: 'precondition', reason: 'invalid-state' },
        checkExport: initialCheckExportState,
      }),
    ).toEqual({ step1: 'done', step2: 'warning', step3: 'warning' });
  });
});

describe('B-08 发布前检查与发布记录失败文案本地化（零英文错误码泄漏）', () => {
  afterEach(() => {
    setUiLanguage('zh-CN');
  });

  it('precondition 在四语下均渲染自然文案，绝不裸露 (precondition)', () => {
    const expected: Readonly<Record<'zh-CN' | 'zh-TW' | 'en' | 'ja', string>> = {
      'zh-CN': '发布前检查尚未全部通过',
      'zh-TW': '發布前檢查尚未全部通過',
      en: 'Pre-publish checks incomplete',
      ja: '公開前チェックがまだ完了していません',
    };
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      setUiLanguage(locale);
      const out = html(
        viewProps({
          precheck: { status: 'failed', errorKind: 'precondition' },
          record: { status: 'failed', errorKind: 'precondition' },
        }),
      );
      expect(out).toContain(expected[locale]);
      expect(out).not.toContain('(precondition)');
      expect(out).not.toContain('（precondition）');
    }
  });

  it('其他 errorKind 与未知错误码均转为本地化说明，不裸露内部英文键', () => {
    setUiLanguage('zh-CN');
    const out = html(
      viewProps({
        precheck: { status: 'failed', errorKind: 'locked' },
        record: { status: 'failed', errorKind: 'unexpected_code' },
      }),
    );
    expect(out).toContain('项目被锁定');
    expect(out).toContain('未知原因');
    expect(out).not.toContain('(locked)');
    expect(out).not.toContain('（locked）');
    expect(out).not.toContain('unexpected_code');
  });

  it('PR 4B R2 防线：PublishPanel 任务终态清空 task.current 且 DeploySyncSection 轮询去重与预检防重锁', () => {
    const publishSrc = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/features/publish/PublishPanel.tsx',
      ),
      'utf8',
    );
    expect(publishSrc).toMatch(
      /event\.type === 'task\.done' && event\.taskId === id[\s\S]*task\.current = null/u,
    );

    const deploySrc = fs.readFileSync(
      path.resolve(
        import.meta.dirname,
        '../../../../apps/studio/src/ui/features/publish/DeploySyncSection.tsx',
      ),
      'utf8',
    );
    expect(deploySrc).toMatch(/const check = \(id: string\): void => \{\s*clearPollTimer\(\);/u);
    expect(deploySrc).toContain('planningBusyRef');
  });
});
