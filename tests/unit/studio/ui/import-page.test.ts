/**
 * 导入页（features/import/ImportPage）的展示与纯逻辑断言（1:1 原型重构版 `#view-import`）。
 *
 * 与 pages.test.ts 同一条约定：不引 testing-library，事件交互留给 e2e；这里断言
 * 新版布局结构（.import-flow-body / .imp-drop-stage / .imp-drop-box / .imp-queue-workspace /
 * [data-ifilt] / .imp-grid / .imp-card / .imp-bottom-bar）、只读与错误态边界，并完整保留
 * validateUploadFile / UPLOAD_CHUNK_SIZE / uploadSingleFile / runPostImportWorks 等纯函数与上传逻辑校验。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import {
  errorKindLabels,
  messages,
  setUiLanguage,
} from '../../../../apps/studio/src/ui/app/messages.js';
import { ImportBottomBar } from '../../../../apps/studio/src/ui/features/import/ImportBottomBar.js';
import { u3Copy } from '../../../../apps/studio/src/ui/features/library/u3-copy.js';
import {
  ImportPage,
  ImportView,
  ServerUploadView,
} from '../../../../apps/studio/src/ui/features/import/ImportPage.js';
import {
  defaultSelection,
  formatBytes,
  MAX_UPLOAD_FILE_BYTES,
  runPostImportWorks,
  UPLOAD_CHUNK_SIZE,
  uploadSingleFile,
  validateUploadFile,
  type PostImportMode,
} from '../../../../apps/studio/src/ui/features/import/import-model.js';
import { RuntimeProvider } from '../../../../apps/studio/src/ui/data/runtime-context.js';
import { createClientFixture } from './client-fixture.js';
import { ImageStoreContext } from '../../../../apps/studio/src/ui/data/image-context.js';
import { createImageStore } from '../../../../apps/studio/src/ui/data/images.js';
import type {
  ErrorKind,
  ImportApplyPayload,
  ImportCandidateView,
  ImportScanPayload,
} from '../../../../apps/studio/src/ui/data/types.js';

const PHOTO_DIR = 'E:/照片/2026 春季扫街';

function candidate(overrides: Partial<ImportCandidateView> = {}): ImportCandidateView {
  return {
    path: `${PHOTO_DIR}/IMG_0001.png`,
    fileName: 'IMG_0001.png',
    bytes: 74,
    mime: 'image/png',
    width: 8,
    height: 8,
    sha256: 'a'.repeat(64),
    duplicateOf: null,
    ...overrides,
  };
}

function scanPayload(candidates: ImportCandidateView[]): ImportScanPayload {
  return { directory: PHOTO_DIR, candidates, total: candidates.length };
}

const NOOP = (): void => {};

const STORE = createImageStore({
  assetImage: () => Promise.resolve(null),
  importThumb: () => Promise.resolve(null),
});

function renderView(overrides: {
  directory?: string;
  payload?: ImportScanPayload | null;
  selected?: string[];
  applying?: boolean;
  applyResult?: ImportApplyPayload | null;
  applyRequested?: number | null;
  appliedPaths?: string[];
  scanError?: ErrorKind | null;
  applyError?: ErrorKind | null;
  onPickDirectory?: () => void;
  picking?: boolean;
  readOnly?: boolean;
  postImportMode?: PostImportMode;
  onPostImportModeChange?: (mode: PostImportMode) => void;
}): string {
  return renderToStaticMarkup(
    createElement(
      ImageStoreContext.Provider,
      { value: STORE },
      createElement(ImportView, {
        directory: overrides.directory ?? PHOTO_DIR,
        onDirectoryChange: NOOP,
        scanning: false,
        onScan: NOOP,
        payload: overrides.payload ?? null,
        scanError: overrides.scanError ?? null,
        selected: overrides.selected ?? [],
        onToggle: NOOP,
        applying: overrides.applying ?? false,
        onApply: NOOP,
        applyResult: overrides.applyResult ?? null,
        applyRequested: overrides.applyRequested ?? null,
        appliedPaths: overrides.appliedPaths ?? [],
        applyError: overrides.applyError ?? null,
        ...(overrides.onPickDirectory === undefined
          ? {}
          : { onPickDirectory: overrides.onPickDirectory }),
        ...(overrides.picking === undefined ? {} : { picking: overrides.picking }),
        ...(overrides.readOnly === undefined ? {} : { readOnly: overrides.readOnly }),
        ...(overrides.postImportMode === undefined
          ? {}
          : { postImportMode: overrides.postImportMode }),
        ...(overrides.onPostImportModeChange === undefined
          ? {}
          : { onPostImportModeChange: overrides.onPostImportModeChange }),
      }),
    ),
  );
}

describe('ImportView（空态舞台与来源选择）', () => {
  it('渲染 .import-flow-body / .imp-drop-stage / .imp-drop-box 空态与目录扫描控件，不再渲染旧 Steps/PageHeader', () => {
    const html = renderView({});
    expect(html).toContain(u3Copy().importFlow.heading);
    expect(html).toContain('class="import-flow-body"');
    expect(html).toContain('class="imp-empty-stage imp-drop-stage"');
    expect(html).toContain('class="imp-drop-box"');
    expect(html).toContain('data-psb="import-dropzone"');
    expect(html).toContain(messages.import.directoryLabel);
    expect(html).toContain(messages.import.scan);
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain('aria-current="step"');
    expect(html).not.toContain('data-psb="page-header"');
    expect(html).not.toContain('data-psb="surface-card"');

    // 目录为空时扫描按钮禁用
    const emptyDir = renderView({ directory: '' });
    expect(emptyDir).toMatch(
      /<button[^>]*>[\s\S]*<span>扫描目录<\/span><\/button>/.test(emptyDir)
        ? /<button[^>]*disabled=""[^>]*>[\s\S]*<span>扫描目录<\/span><\/button>/
        : /disabled=""/,
    );
  });

  it('扫描过但目录里没有可导入的照片 → 切入 .imp-queue-workspace 空态并禁用底部导入按钮', () => {
    const html = renderView({ payload: scanPayload([]) });
    expect(html).toContain('class="imp-queue-workspace"');
    expect(html).toContain('data-ifilt="all"');
    expect(html).toContain('data-ifilt="unimported"');
    expect(html).toContain('data-ifilt="imported"');
    expect(html).toContain('class="imp-contact-grid imp-grid"');
    expect(html).toContain(messages.import.emptyTitle);
    expect(html).toContain(messages.import.emptyDescription);
    expect(html).toContain('class="imp-bottom-bar"');
    expect(html).toContain('该文件夹内没有可导入的照片');
    expect(html).toContain('disabled=""');
  });

  it('桌面壳传入 onPickDirectory 时渲染「选择照片」与「选择文件夹」；选取中禁用并换文案', () => {
    const browser = renderView({});
    expect(browser).not.toContain('data-psb="import-pick-directory"');
    expect(browser).not.toContain('data-psb="import-pick-files"');

    const shell = renderView({ onPickDirectory: NOOP });
    expect(shell).toContain('data-psb="import-pick-files"');
    expect(shell).toContain('data-psb="import-pick-directory"');
    expect(shell).toContain('<span>选择照片</span>');
    expect(shell).toContain('<span>选择文件夹</span>');
    expect(shell).not.toContain('disabled=""');

    const picking = renderView({ onPickDirectory: NOOP, picking: true });
    expect(picking).toContain(`<span>${messages.import.picking}</span>`);
    expect(picking).toMatch(/data-psb="import-pick-files"[^>]*disabled=""/);
    expect(picking).toMatch(/data-psb="import-pick-directory"[^>]*disabled=""/);
  });
});

describe('ImportView（队列网格、筛选与底部操作栏）', () => {
  it('渲染 .imp-queue-workspace / [data-ifilt] / .imp-grid / .imp-card；重复卡片标「已存在」与「与已有素材相同」', () => {
    const html = renderView({
      payload: scanPayload([
        candidate({ bytes: 2411724 }),
        candidate({
          path: `${PHOTO_DIR}/IMG_0002.png`,
          fileName: 'IMG_0002.png',
          width: 12,
          height: 6,
          bytes: 120,
          duplicateOf: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
        }),
      ]),
    });
    expect(html).toContain('class="imp-queue-workspace"');
    expect(html).toContain('data-ifilt="all"');
    expect(html).toContain('data-ifilt="unimported"');
    expect(html).toContain('data-ifilt="imported"');
    expect(html).toContain('class="imp-contact-grid imp-grid"');
    expect(html).toContain('class="imp-card"');
    expect(html).toContain('data-psb="import-queue-row"');
    expect(html).toContain('IMG_0001.png');
    expect(html).toContain('8 × 8');
    expect(html).toContain('12 × 6');
    expect(html).toContain('2.3 MB');
    expect(html).toContain('120 B');
    expect(html).toContain('data-state="fresh"');
    expect(html).toContain('data-state="dup"');
    expect(html).toContain('data-status="skipped"');
    expect(html).toContain('已存在');
    expect(html).toContain('class="imp-bottom-bar"');
  });

  it('队列界面绝不传 createWorks 参数给后端', () => {
    const html = renderView({ payload: scanPayload([candidate()]) });
    expect(html).not.toContain('createWorks');
  });

  it('每个候选卡片带按文件名命名的复选框，勾选状态与 data-checked 回显', () => {
    const payload = scanPayload([
      candidate(),
      candidate({ path: `${PHOTO_DIR}/IMG_0002.png`, fileName: 'IMG_0002.png' }),
    ]);
    const html = renderView({ payload, selected: [`${PHOTO_DIR}/IMG_0001.png`] });
    expect(html).toContain('aria-label="IMG_0001.png"');
    expect(html).toContain('aria-label="IMG_0002.png"');
    expect(html).toMatch(/<input[^>]*aria-label="IMG_0001\.png"[^>]*checked=""/);
    expect(html).not.toMatch(/<input[^>]*aria-label="IMG_0002\.png"[^>]*checked=""/);
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('data-checked="false"');
  });

  it('筛选计数、统计条与跳过损坏文件提示在队列工作区和 .imp-bottom-bar 正确插值', () => {
    const html = renderView({
      payload: { directory: PHOTO_DIR, candidates: [candidate()], total: 5 },
      selected: [`${PHOTO_DIR}/IMG_0001.png`],
    });
    expect(html).toContain('全部 <span class="num">(1)</span>');
    expect(html).toContain('未导入 <span class="num">(1)</span>');
    expect(html).toContain('已导入 <span class="num">(0)</span>');
    expect(html).toContain('另有 4 个不支持或损坏文件已跳过');
    expect(html).toContain('<strong class="imp-gold-num num">1</strong>');
  });

  it('未勾选时底部导入按钮禁用；勾选后可用，applying 时显示进度条、「正在导入…」且卡片标 data-status="running"', () => {
    const payload = scanPayload([candidate()]);
    const unselected = renderView({ payload });
    expect(unselected).toMatch(/class="[^"]*imp-cta-btn"[^>]*disabled=""/);

    const selected = renderView({ payload, selected: [`${PHOTO_DIR}/IMG_0001.png`] });
    expect(selected).toContain('<span>开始导入</span>');
    expect(selected).not.toContain('disabled=""');

    const applying = renderView({
      payload,
      selected: [`${PHOTO_DIR}/IMG_0001.png`],
      applying: true,
    });
    expect(applying).toContain('正在导入…');
    expect(applying).toContain('正在导入（1 张）…');
    expect(applying).toContain('role="progressbar"');
    expect(applying).toContain('data-status="running"');
    expect(applying).toMatch(/class="[^"]*imp-cta-btn"[^>]*disabled=""/);
  });
});

describe('ImportView（应用结果与错误态）', () => {
  const RESULT: ImportApplyPayload = {
    imported: [
      {
        assetId: '01JD8Q2W3X4Y5Z6A7B8C9DBA01',
        sha256: 'b'.repeat(64),
        originalPath: 'assets/originals/' + 'b'.repeat(64) + '.png',
        workId: null,
      },
    ],
    skipped: [{ path: `${PHOTO_DIR}/IMG_0002.png`, reason: 'duplicate' }],
  };

  it('应用结果：.imp-bottom-bar 完成摘要 + 卡片状态标记 + 「去预览」与「前往照片与作品」', () => {
    const html = renderView({
      payload: scanPayload([
        candidate(),
        candidate({
          path: `${PHOTO_DIR}/IMG_0002.png`,
          fileName: 'IMG_0002.png',
          duplicateOf: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
        }),
      ]),
      applyResult: RESULT,
      applyRequested: 2,
      appliedPaths: [`${PHOTO_DIR}/IMG_0001.png`, `${PHOTO_DIR}/IMG_0002.png`],
    });
    expect(html).toContain('role="status"');
    expect(html).toContain('已导入 1 张照片 · 跳过 1 张');
    expect(html).toContain('data-state="imported"');
    expect(html).toContain('data-status="done"');
    expect(html).toContain('已入库');
    expect(html).toContain('data-state="corrupt"');
    expect(html).toContain('data-status="skipped"');
    expect(html).toContain('已跳过');
    expect(html).toContain('IMG_0002.png');
    expect(html).toContain(messages.import.skipReasons.duplicate);
    expect(html).toContain('href="#/preview"');
    expect(html).toContain('href="#/media"');
  });

  it('扫描失败按 errorKind 显示（locked → 锁文案 + role="alert"）', () => {
    const html = renderView({ scanError: 'locked' });
    expect(html).toContain('role="alert"');
    expect(html).toContain(messages.import.scanFailed);
    expect(html).toContain(errorKindLabels.locked);
  });

  it('应用失败按 errorKind 显示（env → 环境文案 + role="alert"，空态与队列态均可见）', () => {
    const dropErrorHtml = renderView({ applyError: 'env' });
    expect(dropErrorHtml).toContain('role="alert"');
    expect(dropErrorHtml).toContain(messages.import.applyFailed);
    expect(dropErrorHtml).toContain(errorKindLabels.env);

    const queueErrorHtml = renderView({
      payload: scanPayload([candidate()]),
      selected: [`${PHOTO_DIR}/IMG_0001.png`],
      applyError: 'env',
    });
    expect(queueErrorHtml).toContain('role="alert"');
    expect(queueErrorHtml).toContain(messages.import.applyFailed);
    expect(queueErrorHtml).toContain(errorKindLabels.env);
  });
});

describe('默认勾选与字节格式化（纯函数）', () => {
  it('新图默认全选、重复项默认不选', () => {
    const fresh = candidate();
    const duplicate = candidate({
      path: `${PHOTO_DIR}/IMG_0002.png`,
      duplicateOf: '01JD8Q2W3X4Y5Z6A7B8C9DA001',
    });
    expect(defaultSelection([fresh, duplicate, candidate({ path: `${PHOTO_DIR}/3.png` })])).toEqual(
      [fresh.path, `${PHOTO_DIR}/3.png`],
    );
    expect(defaultSelection([])).toEqual([]);
  });

  it('字节按 B / KB / MB 一档一位小数', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(2411724)).toBe('2.3 MB');
  });
});

describe('ImportPage（容器冒烟）', () => {
  it('mock client 下渲染出目录输入、扫描按钮与目录占位文案', () => {
    const html = renderToStaticMarkup(
      createElement(ImportPage, { client: createClientFixture(), onImported: NOOP }),
    );
    expect(html).toContain('class="import-flow-body"');
    expect(html).toContain('class="imp-empty-stage imp-drop-stage"');
    expect(html).toContain(messages.import.directoryLabel);
    expect(html).toContain(messages.import.scan);
    expect(html).toContain(messages.import.directoryPlaceholder);
    expect(html).toContain('data-psb="import-recursive-switch"');
    expect(html).toContain('role="switch"');
  });

  it('server 模式隐藏本机目录路径、选择文件夹按钮与扫描文案，渲染上传空态舞台（选择照片 / 选择文件夹）', () => {
    const html = renderToStaticMarkup(
      createElement(
        RuntimeProvider,
        {
          value: {
            runtimeMode: 'server',
            authMode: 'server-session',
            authenticated: true,
            initialized: true,
            onLogout: () => Promise.resolve(),
          },
        },
        createElement(ImportPage, { client: createClientFixture(), onImported: NOOP }),
      ),
    );
    expect(html).not.toContain(messages.import.directoryLabel);
    expect(html).not.toContain('data-psb="import-pick-directory"');
    expect(html).not.toContain(messages.import.scan);
    expect(html).toContain('data-psb="server-upload-page"');
    expect(html).toContain('class="import-flow-body"');
    expect(html).toContain('class="imp-empty-stage imp-drop-stage"');
    expect(html).toContain('class="imp-drop-box"');
    expect(html).toContain('data-psb="upload-dropzone"');
    expect(html).toContain('data-psb="upload-file-input"');
    expect(html).toContain('data-psb="upload-folder-input"');
    expect(html).toContain('data-psb="upload-select-files"');
    expect(html).toContain('data-psb="upload-select-folder"');
    expect(html).toContain('<span>选择照片</span>');
    expect(html).toContain('<span>选择文件夹</span>');
    expect(html).toContain('支持 JPG / PNG / WebP / TIFF / HEIC 及相机 RAW');
  });
});

describe('自托管浏览器分片上传校验与队列工作区', () => {
  it('validateUploadFile：接受 jpg/jpeg/png/webp/tiff/tif/heic/heif 与 8 种相机 RAW（≤100 MiB），拒绝 gif/svg/avif/超限/空文件', () => {
    expect(validateUploadFile({ name: 'a.jpg', size: 1024, type: 'image/jpeg' })).toEqual({
      ok: true,
      mime: 'image/jpeg',
    });
    expect(validateUploadFile({ name: 'a.TIF', size: 2048, type: '' })).toEqual({
      ok: true,
      mime: 'image/tiff',
    });
    expect(
      validateUploadFile({ name: 'exact.webp', size: MAX_UPLOAD_FILE_BYTES, type: 'image/webp' }),
    ).toEqual({
      ok: true,
      mime: 'image/webp',
    });
    expect(validateUploadFile({ name: 'iphone.heic', size: 4096, type: '' })).toEqual({
      ok: true,
      mime: 'image/heic',
    });
    expect(validateUploadFile({ name: 'apple.HEIF', size: 4096, type: 'image/heif' })).toEqual({
      ok: true,
      mime: 'image/heic',
    });
    expect(validateUploadFile({ name: 'leica.dng', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-adobe-dng',
    });
    expect(validateUploadFile({ name: 'raw.cr2', size: 100, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-canon-cr2',
    });
    expect(validateUploadFile({ name: 'canon.CR3', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-canon-cr3',
    });
    expect(validateUploadFile({ name: 'nikon.nef', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-nikon-nef',
    });
    expect(validateUploadFile({ name: 'sony.arw', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-sony-arw',
    });
    expect(validateUploadFile({ name: 'fuji.raf', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-fuji-raf',
    });
    expect(validateUploadFile({ name: 'om.orf', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-olympus-orf',
    });
    expect(validateUploadFile({ name: 'lumix.rw2', size: 1024, type: '' })).toEqual({
      ok: true,
      mime: 'image/x-panasonic-rw2',
    });

    expect(validateUploadFile({ name: 'anim.gif', size: 100, type: 'image/gif' })).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(validateUploadFile({ name: 'vector.svg', size: 100, type: 'image/svg+xml' })).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(validateUploadFile({ name: 'modern.avif', size: 100, type: 'image/avif' })).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(
      validateUploadFile({ name: 'huge.png', size: MAX_UPLOAD_FILE_BYTES + 1, type: 'image/png' }),
    ).toEqual({
      ok: false,
      reason: 'size-limit',
    });
    expect(validateUploadFile({ name: 'empty.jpg', size: 0, type: 'image/jpeg' })).toEqual({
      ok: false,
      reason: 'empty',
    });
  });

  it('ServerUploadView：<input accept> 放行 HEIC 与 8 种 RAW，队列工作区渲染 [data-ifilt]/.imp-grid/.imp-card/.imp-bottom-bar 且 JPEG 渲染 <img> 而 HEIC/RAW 渲染格式徽标无破图', () => {
    const file = new Blob(['x'], { type: 'application/octet-stream' }) as File;
    const html = renderToStaticMarkup(
      createElement(ServerUploadView, {
        queue: [
          {
            id: 'q-jpg',
            file,
            fileName: 'sunset.jpg',
            bytes: 4096,
            mime: 'image/jpeg',
            previewUrl: 'blob:https://example.com/jpeg-1',
            status: 'queued',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
          },
          {
            id: 'q-heic',
            file,
            fileName: 'iphone.heic',
            bytes: 8192,
            mime: 'image/heic',
            previewUrl: null,
            status: 'queued',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
          },
          {
            id: 'q-cr3',
            file,
            fileName: 'canon.cr3',
            bytes: 16384,
            mime: 'image/x-canon-cr3',
            previewUrl: null,
            status: 'queued',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
          },
          {
            id: 'q-nef',
            file,
            fileName: 'nikon.nef',
            bytes: 16384,
            mime: 'image/x-nikon-nef',
            previewUrl: 'blob:https://example.com/should-ignore-raw',
            status: 'queued',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
          },
        ],
        dragging: false,
        uploading: false,
        onDragOverChange: NOOP,
        onAddFiles: NOOP,
        onStartUpload: NOOP,
        onRetryFailed: NOOP,
        onClearDone: NOOP,
        onRemoveItem: NOOP,
      }),
    );

    const acceptMatch = /accept="([^"]+)"/.exec(html);
    expect(acceptMatch).not.toBeNull();
    const acceptList = (acceptMatch?.[1] ?? '').split(',');
    for (const token of [
      '.heic',
      '.heif',
      '.dng',
      '.cr2',
      '.cr3',
      '.nef',
      '.arw',
      '.raf',
      '.orf',
      '.rw2',
      'image/heic',
      'image/heif',
    ]) {
      expect(acceptList).toContain(token);
    }

    expect(html).toContain('class="imp-queue-workspace"');
    expect(html).toContain('data-ifilt="all"');
    expect(html).toContain('data-ifilt="unimported"');
    expect(html).toContain('data-ifilt="imported"');
    expect(html).toContain('class="imp-contact-grid imp-grid"');
    expect(html).toContain('class="imp-card"');
    expect(html).toContain('class="imp-bottom-bar"');
    expect(html).toContain('data-psb="upload-queue"');
    expect(html).toContain('data-psb="upload-start"');

    expect(html).toContain(
      '<img alt="" decoding="async" loading="lazy" src="blob:https://example.com/jpeg-1"/>',
    );
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).toContain('data-psb="upload-thumb-format-badge"');
    expect(html).toContain('>HEIC</span>');
    expect(html).toContain('>CR3</span>');
    expect(html).toContain('>NEF</span>');
  });

  it('ServerUploadView 渲染队列状态、秒传提示、重试/清空按钮与完成后的媒体/预览入口', () => {
    const file = new Blob(['x'], { type: 'image/jpeg' }) as File;
    const html = renderToStaticMarkup(
      createElement(ServerUploadView, {
        queue: [
          {
            id: 'q1',
            file,
            fileName: 'sunset.jpg',
            bytes: 4096,
            mime: 'image/jpeg',
            previewUrl: null,
            status: 'duplicate',
            uploadedChunks: 1,
            totalChunks: 1,
            retryable: false,
          },
          {
            id: 'q2',
            file,
            fileName: 'broken.png',
            bytes: 2048,
            mime: 'image/png',
            previewUrl: null,
            status: 'failed',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
            error: '网络中断',
          },
        ],
        dragging: false,
        uploading: false,
        onDragOverChange: NOOP,
        onAddFiles: NOOP,
        onStartUpload: NOOP,
        onRetryFailed: NOOP,
        onClearDone: NOOP,
        onRemoveItem: NOOP,
      }),
    );
    expect(html).toContain('sunset.jpg');
    expect(html).toContain('已存在');
    expect(html).toContain('broken.png');
    expect(html).toContain('网络中断');
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-psb="upload-retry"');
    expect(html).toContain('data-psb="upload-clear-done"');
    expect(html).toContain('href="#/preview"');
    expect(html).toContain('href="#/media"');
  });

  it('uploadSingleFile：SHA-256 秒传去重时直接返回 duplicate，不上传分片也不 commit', async () => {
    const base = createClientFixture();
    let chunkCalls = 0;
    let commitCalls = 0;
    const client = {
      ...base,
      uploadChunk: async (
        uploadId: string,
        index: number,
        chunk: Blob | ArrayBuffer | Uint8Array,
      ) => {
        chunkCalls += 1;
        return base.uploadChunk(uploadId, index, chunk);
      },
      uploadCommit: async (uploadId: string) => {
        commitCalls += 1;
        return base.uploadCommit(uploadId);
      },
    };
    const file = Object.assign(new Blob(['hello']), { name: 'alley.png' });
    const outcome = await uploadSingleFile({
      client,
      file,
      mime: 'image/png',
      // 匹配 client-fixture 里 ASSET_ALLEY 的 sha256
      hashFn: () =>
        Promise.resolve('aa71f0f1e6e4a2d8c3b0a9f8e7d6c5b4a39281706f5e4d3c2b1a0987654321fe'),
    });
    expect(outcome.status).toBe('duplicate');
    expect(chunkCalls).toBe(0);
    expect(commitCalls).toBe(0);
  });

  it('uploadSingleFile：分片并发 ≤3、单分片失败自动重试，commit 绝不传 createWorks: true', async () => {
    const base = createClientFixture();
    const totalBytes = UPLOAD_CHUNK_SIZE * 4 + 512; // 5 个分片
    let inFlight = 0;
    let maxInFlight = 0;
    let chunk2Attempts = 0;
    let commitBody: unknown;

    const client = {
      ...base,
      uploadInit: async (req: Parameters<typeof base.uploadInit>[0]) => {
        const res = await base.uploadInit(req);
        if (res.ok && res.value.status === 'ready') {
          // 即使服务端声明更大并发，客户端也严格限制 ≤3
          return { ok: true as const, value: { ...res.value, maxConcurrency: 6 } };
        }
        return res;
      },
      uploadChunk: async (
        uploadId: string,
        index: number,
        chunk: Blob | ArrayBuffer | Uint8Array,
      ) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        try {
          if (index === 2 && chunk2Attempts === 0) {
            chunk2Attempts += 1;
            return { ok: false as const, errorKind: 'env' as const };
          }
          if (index === 2) {
            chunk2Attempts += 1;
          }
          return await base.uploadChunk(uploadId, index, chunk);
        } finally {
          inFlight -= 1;
        }
      },
      uploadCommit: async (uploadId: string, req?: Parameters<typeof base.uploadCommit>[1]) => {
        commitBody = req;
        return base.uploadCommit(uploadId, req);
      },
    };

    const file = Object.assign(new Blob([new Uint8Array(totalBytes)]), { name: 'big.jpg' });
    const progressEvents: number[] = [];
    const outcome = await uploadSingleFile({
      client,
      file,
      mime: 'image/jpeg',
      hashFn: () => Promise.resolve(undefined),
      onChunkProgress: (done) => {
        progressEvents.push(done);
      },
    });
    expect(outcome.status).toBe('done');
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(chunk2Attempts).toBe(2);
    expect(commitBody).toEqual({});
    expect(progressEvents[progressEvents.length - 1]).toBe(5);
  });

  it('runPostImportWorks 在导入后前端顺序调用 createWork（不碰后端 createWorks）', async () => {
    const baseClient = createClientFixture();
    const createCalls: unknown[] = [];
    const saveCalls: unknown[] = [];
    const trackingClient = {
      ...baseClient,
      createWork: (input: Parameters<typeof baseClient.createWork>[0]) => {
        createCalls.push(input);
        return baseClient.createWork(input);
      },
      saveWork: (id: string, patch: Readonly<Record<string, unknown>>) => {
        saveCalls.push({ id, patch });
        return baseClient.saveWork(id, patch);
      },
    };
    const state = await baseClient.state();
    if (!state.ok) {
      throw new Error('state 失败');
    }
    const assetIds = (state.value.assets ?? []).slice(0, 2).map((a) => a.id);

    const singles = await runPostImportWorks(trackingClient, assetIds, 'create-singles', '');
    expect(singles.createdSingles).toBe(assetIds.length);
    expect(createCalls).toHaveLength(assetIds.length);

    createCalls.length = 0;
    const series = await runPostImportWorks(trackingClient, assetIds, 'create-series', '春季扫街');
    expect(series.createdSeriesId).not.toBeNull();
    expect(series.memberCount).toBe(assetIds.length);
    expect(createCalls).toEqual([{ kind: 'series', members: assetIds, coverAssetId: null }]);
    expect(saveCalls).toEqual([{ id: series.createdSeriesId, patch: { title: '春季扫街' } }]);
  });

  it('ImportView 与 ServerUploadView 在 readOnly 时显示保护横幅并禁用空态与底部栏交互控件', () => {
    // 1) 空态下显示只读横幅并禁用选择/扫描按钮
    const importEmptyHtml = renderView({
      directory: PHOTO_DIR,
      readOnly: true,
      onPickDirectory: NOOP,
    });
    expect(importEmptyHtml).toContain('data-psb="import-readonly"');
    expect(importEmptyHtml).toContain('role="status"');
    expect(importEmptyHtml).toMatch(/data-psb="import-pick-files"[^>]*disabled=""/);
    expect(importEmptyHtml).toMatch(/data-psb="import-pick-directory"[^>]*disabled=""/);

    // 2) 队列态下显示只读横幅、禁用复选框、import-post-options 与开始导入按钮
    const importQueueHtml = renderView({
      payload: scanPayload([candidate()]),
      selected: [`${PHOTO_DIR}/IMG_0001.png`],
      readOnly: true,
      postImportMode: 'create-series',
      onPostImportModeChange: NOOP,
    });
    expect(importQueueHtml).toContain('data-psb="import-readonly"');
    expect(importQueueHtml).toContain('data-psb="import-post-options"');
    expect(importQueueHtml).toContain('role="radiogroup"');
    expect(importQueueHtml).toContain('data-psb="import-post-series-title"');
    expect(importQueueHtml).toMatch(/data-psb="import-post-series-title"[^>]*disabled=""/);
    const importRadios = [
      ...importQueueHtml.matchAll(/<input[^>]*name="psb-post-import-mode"[^>]*>/g),
    ].map((m) => m[0]);
    expect(importRadios).toHaveLength(3);
    expect(importRadios.every((tag) => tag.includes('disabled=""'))).toBe(true);
    expect(importQueueHtml).toMatch(/class="[^"]*imp-cta-btn"[^>]*disabled=""/);

    // 3) ServerUploadView 空态与队列态只读锁定
    const uploadEmptyHtml = renderToStaticMarkup(
      createElement(ServerUploadView, {
        queue: [],
        dragging: false,
        uploading: false,
        readOnly: true,
        onPostImportModeChange: NOOP,
        onDragOverChange: NOOP,
        onAddFiles: NOOP,
        onStartUpload: NOOP,
        onRetryFailed: NOOP,
        onClearDone: NOOP,
        onRemoveItem: NOOP,
      }),
    );
    expect(uploadEmptyHtml).toContain('data-psb="import-readonly"');
    expect(uploadEmptyHtml).toMatch(/data-psb="upload-select-files"[^>]*disabled=""/);
    expect(uploadEmptyHtml).toMatch(/data-psb="upload-select-folder"[^>]*disabled=""/);

    const file = new Blob(['x'], { type: 'image/jpeg' }) as File;
    const uploadQueueHtml = renderToStaticMarkup(
      createElement(ServerUploadView, {
        queue: [
          {
            id: 'q-ro',
            file,
            fileName: 'sunset.jpg',
            bytes: 4096,
            mime: 'image/jpeg',
            previewUrl: null,
            status: 'queued',
            uploadedChunks: 0,
            totalChunks: 1,
            retryable: true,
          },
        ],
        dragging: false,
        uploading: false,
        readOnly: true,
        onPostImportModeChange: NOOP,
        onDragOverChange: NOOP,
        onAddFiles: NOOP,
        onStartUpload: NOOP,
        onRetryFailed: NOOP,
        onClearDone: NOOP,
        onRemoveItem: NOOP,
      }),
    );
    expect(uploadQueueHtml).toContain('data-psb="import-readonly"');
    expect(uploadQueueHtml).toContain('data-psb="import-post-options"');
    const uploadRadios = [
      ...uploadQueueHtml.matchAll(/<input[^>]*name="psb-post-import-mode"[^>]*>/g),
    ].map((m) => m[0]);
    expect(uploadRadios).toHaveLength(3);
    expect(uploadRadios.every((tag) => tag.includes('disabled=""'))).toBe(true);
    expect(uploadQueueHtml).toMatch(/data-psb="upload-start"[^>]*disabled=""/);
  });

  it('ImportBottomBar 随当前界面语言输出英文组照标题占位与导入后摘要', () => {
    setUiLanguage('en');
    try {
      const copy = {
        modeLibraryOnly: 'Library only',
        modeCreateSingles: 'Create singles',
        modeCreateSeries: 'Create series',
        modeGroupAria: 'After import',
        startLabel: 'Import',
        runningLabel: 'Importing…',
        continueNextLabel: 'Import more',
        goMediaLabel: 'Open Media',
        goPreviewLabel: 'Preview',
        retryFailedLabel: 'Retry failed',
        clearDoneLabel: 'Clear completed',
        openSeriesEditorLabel: 'Edit series',
      };
      const pickHtml = renderToStaticMarkup(
        createElement(ImportBottomBar, {
          phase: 'pick',
          summaryContent: '2 selected',
          postImportMode: 'create-series',
          onPostImportModeChange: NOOP,
          postSeriesTitle: '',
          onPostSeriesTitleChange: NOOP,
          ctaDisabled: false,
          onStart: NOOP,
          copy,
        }),
      );
      expect(pickHtml).toContain('New series title');
      expect(pickHtml).toContain('Optional title');
      expect(pickHtml).not.toContain('组照标题');

      const doneHtml = renderToStaticMarkup(
        createElement(ImportBottomBar, {
          phase: 'done',
          summaryContent: '',
          doneContent: 'Done',
          postSummary: {
            mode: 'create-singles',
            createdSingles: 2,
            createdSeriesId: null,
            seriesTitle: '',
            memberCount: 2,
            failedCount: 0,
          },
          ctaDisabled: false,
          onStart: NOOP,
          copy,
        }),
      );
      expect(doneHtml).toContain('2');
      expect(doneHtml).not.toContain('单图作品');
    } finally {
      setUiLanguage('zh-CN');
    }
  });
});

afterEach(() => {
  setUiLanguage('zh-CN');
});
