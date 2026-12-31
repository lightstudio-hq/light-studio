/**
 * U-：作品编辑页的展示断言（renderToStaticMarkup，纯 props 驱动）。
 *
 * 覆盖三局面（loading / 读取失败 / 就绪）与就绪态下的媒体台、缩略图条、
 * 照片信息、所属组照、标题字素计数、脏标记、保存中、成功时间、失败信封；
 * 输入与点击的交互（含未保存离开）归 e2e（D-112），这里不引 testing-library。
 * 用 createElement 而非 JSX：JSX 运行时（react/jsx-runtime）要从 tests 目录向上
 * 解析，落不到 apps/studio 的依赖里（testing.ts 注释记了同一条教训）。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { WorkEditorView } from '../../../../apps/studio/src/ui/features/work-editor/WorkEditorView.js';
import type {
  WorkEditorMedia,
  WorkEditorViewState,
} from '../../../../apps/studio/src/ui/features/work-editor/WorkEditorView.js';
import { WorkEditorPage } from '../../../../apps/studio/src/ui/features/work-editor/WorkEditorPage.js';
import { interpolate, workEditorMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import { StudioClientContext } from '../../../../apps/studio/src/ui/data/context.js';
import { createClientFixture } from './client-fixture.js';
import { withImageStore } from './image-store-fixture.js';

const TEXT = workEditorMessages['zh-CN'];
const BODY = '山脊上的八帧，按拍摄顺序排列。';
const WORK_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW001';
const ASSET_ID = '01JD8Q2W3X4Y5Z6A7B8C9DA001';
const SERIES_ID = '01JD8Q2W3X4Y5Z6A7B8C9DW009';

const CLEAN: WorkEditorViewState = {
  status: 'ready',
  title: '山径八帧',
  body: BODY,
  textValue: '清晨山脊上的微光。',
  customFields: [{ key: 'year', label: '年份', value: '2026' }],
  savedTitle: '山径八帧',
  savedBody: BODY,
  savedTextValue: '清晨山脊上的微光。',
  savedCustomFields: [{ key: 'year', label: '年份', value: '2026' }],
  saving: false,
  outcome: null,
};

const MEDIA: WorkEditorMedia = {
  photo: {
    assetId: ASSET_ID,
    width: 6000,
    height: 4000,
    mime: 'image/jpeg',
    path: 'photos/2026/ridge-08.jpg',
    sha256: 'a'.repeat(64),
    exif: {
      capturedAt: '2026-05-01T08:15:00Z',
      camera: 'Nikon Z8',
      lens: 'NIKKOR Z 50mm f/1.2',
      focalLength: '50mm',
      aperture: 'f/2.8',
      shutter: '1/500s',
      iso: 100,
      location: { lat: 30.2741, lon: 120.1551 },
      readOk: true,
    },
    params: [{ key: 'film', label: '胶片模拟', value: '标准', source: 'manual' }],
    locationName: { 'zh-CN': '杭州西湖' },
    assetText: { 'zh-CN': '素材原始附注' },
  },
  strip: [
    { workId: WORK_ID, title: '山径八帧', assetId: ASSET_ID, current: true },
    { workId: '01JD8Q2W3X4Y5Z6A7B8C9DW002', title: '巷口', assetId: null, current: false },
  ],
  usages: [{ workId: SERIES_ID, title: '山与雾' }],
};

function renderView(
  state: WorkEditorViewState,
  lang: 'zh-CN' | 'en' = 'zh-CN',
  media: WorkEditorMedia | undefined = MEDIA,
): string {
  return renderToStaticMarkup(
    withImageStore(
      createElement(WorkEditorView, {
        lang,
        state,
        ...(media === undefined ? {} : { media }),
        onTitleChange: () => undefined,
        onBodyChange: () => undefined,
        onTextChange: () => undefined,
        onCustomFieldsChange: () => undefined,
        onSave: () => undefined,
      }),
    ),
  );
}

describe('WorkEditorView 就绪态', () => {
  it('统一骨架：顶部工具条返回、单图徽章、标题/正文表单与保存状态都在', () => {
    const html = renderView(CLEAN);
    expect(html).toContain('data-psb="work-editor-toolbar"');
    expect(html).toContain('href="#/media"');
    expect(html).toContain('返回照片与作品');
    expect(html).toContain('单图');
    expect(html).toContain('data-psb="work-save-status"');
    expect(html).toContain('data-psb="work-save"');
    expect(html).toContain('>保存更改</span>');
    expect(html).toContain(`value="山径八帧"`);
    expect(html).toContain(BODY);
    expect(html).toContain(TEXT.titleLabel);
    expect(html).toContain('工作台备注（仅本地留档，不随页面公开）');
    expect(html).toContain('作品文字与故事');
  });

  it('顶部工具条标题：就绪展示当前标题，空标题用「未命名作品」，读取中提示正在读取', () => {
    const html = renderView(CLEAN);
    expect(html).toContain('href="#/media"');
    expect(html).toContain('<h1 class="ed-tb-title"><span>山径八帧</span></h1>');
    expect(html).toContain('>山径八帧</span>');

    const empty = renderView({ ...CLEAN, title: '', savedTitle: '' });
    expect(empty).toContain('>未命名作品</span>');

    const loading = renderView({ status: 'loading' });
    expect(loading).toContain(`>${TEXT.loading}</span>`);
  });

  it('媒体台大图容器、相邻作品缩略图条标出当前作品、使用位置给出组照链接', () => {
    const html = renderView(CLEAN);
    expect(html).toContain('class="ed-stage"');
    expect(html).toContain('class="ed-hero-box"');
    expect(html).toContain('class="media-card-placeholder"');
    expect(html).toContain('class="ed-strip-list"');
    expect(html).toContain('class="ed-strip-btn"');
    expect(html).toContain(`href="#/works/${WORK_ID}"`);
    expect(html).toContain('data-active="true"');
    expect(html).toContain('同时属于组照');
    expect(html).toContain(`href="#/works/${SERIES_ID}"`);
    expect(html).toContain('山与雾');
  });

  it('照片信息只读展示尺寸、格式、文件与拍摄参数（不含内部接口术语与校验和）', () => {
    const html = renderView(CLEAN);
    expect(html).toContain('data-psb="work-file-info"');
    expect(html).toContain('文件与拍摄参数');
    expect(html).toContain('分辨率');
    expect(html).toContain('6000 × 4000');
    expect(html).toContain('文件格式');
    expect(html).toContain('JPEG');
    expect(html).not.toContain('>image/jpeg<');
    expect(html).toContain('photos/2026/ridge-08.jpg');
    expect(html).not.toContain('aaaaaaaaaaaaaaaa…');
    expect(html).not.toContain('素材接口');
    expect(html).not.toContain('asset API');
  });

  it('找不到素材时照片台给出缺图说明，不渲染档案与组照假数据', () => {
    const html = renderView(CLEAN, 'zh-CN', {
      photo: null,
      strip: [{ workId: WORK_ID, title: '山径八帧', assetId: null, current: true }],
      usages: [],
    });
    expect(html).toContain('当前作品尚未关联可用照片');
    expect(html).not.toContain('data-psb="work-file-info"');
    expect(html).not.toContain('同时属于组照');
  });

  it('标题实时字素计数 n/20，emoji 组合序列算 1', () => {
    const html = renderView({ ...CLEAN, title: '👨‍👩‍👧‍👦' });
    expect(html).toContain('1 / 20');
  });

  it('超过 20 个字素时字段报错、保存按钮禁用（不自动截断）', () => {
    const html = renderView({ ...CLEAN, title: '一二三四五六七八九十一二三四五六七八九十多' });
    expect(html).toContain('21 / 20');
    expect(html).toContain(interpolate(TEXT.titleLimit, { limit: 20 }));
    expect(html).toMatch(/data-psb="work-save"[^>]*disabled/);
  });

  it('未落盘的改动让保存状态变「有未保存更改」，干净时显示「已同步」并禁用保存', () => {
    const dirty = renderView({ ...CLEAN, title: '山径八帧（改）' });
    expect(dirty).toContain('data-tone="dirty"');
    expect(dirty).toContain('有未保存更改');

    const clean = renderView(CLEAN);
    expect(clean).toContain('data-tone="idle"');
    expect(clean).toContain('已同步');
    expect(clean).not.toContain('有未保存更改');
    expect(clean).toMatch(/data-psb="work-save"[^>]*disabled/);
  });

  it('保存中：按钮换文案并禁用，状态条 aria-busy', () => {
    const html = renderView({ ...CLEAN, saving: true });
    expect(html).toContain('正在保存…');
    expect(html).not.toContain('>保存更改</span>');
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/data-psb="work-save"[^>]*disabled/);
  });

  it('保存成功显示「已保存 HH:mm」', () => {
    const html = renderView({ ...CLEAN, outcome: { kind: 'saved' }, savedAt: '09:41' });
    expect(html).toContain(interpolate(TEXT.savedAt, { time: '09:41' }));
    expect(html).toContain('role="status"');
  });

  it('保存失败按信封 errorKind 显示摘要，带 invalid-state 路径', () => {
    const locked = renderView({ ...CLEAN, outcome: { kind: 'failed', errorKind: 'locked' } });
    expect(locked).toContain('data-tone="error"');
    expect(locked).toContain('data-psb="work-save-error"');
    expect(locked).toContain(TEXT.errorKinds.locked);
    expect(locked).toContain('role="alert"');

    const schema = renderView({
      ...CLEAN,
      outcome: {
        kind: 'failed',
        errorKind: 'precondition',
        path: 'content/works/01JD8Q2W3X4Y5Z6A7B8C9DZZZZ.md',
      },
    });
    expect(schema).toContain(TEXT.errorKinds.precondition);
    expect(schema).toContain('content/works/01JD8Q2W3X4Y5Z6A7B8C9DZZZZ.md');
  });

  it('支持 Work.text、Work.customFields、灯箱放大按钮、只读 EXIF/地点与默认折叠「照片拍摄参数与档案信息」', () => {
    const html = renderView(CLEAN);
    expect(html).toContain('data-psb="work-open-lightbox"');
    expect(html).toContain('data-psb="work-caption-input"');
    expect(html).toContain('清晨山脊上的微光。');
    expect(html).toContain('data-psb="work-add-custom-field"');
    expect(html).toContain('class="ed-custom-row"');
    expect(html).toContain('value="年份"');
    expect(html).toContain('value="2026"');
    // 只读 EXIF 与只读地点/附注，绝不输出 GPS 经纬度
    expect(html).toContain('class="ed-exif-kv"');
    expect(html).toContain('Nikon Z8');
    expect(html).toContain('杭州西湖');
    expect(html).toContain('素材原始附注');
    expect(html).not.toContain('30.2741');
    expect(html).not.toContain('120.1551');
    // 文件信息默认折叠（<details> 不带 open 属性）
    expect(html).toMatch(/<details[^>]*data-psb="work-file-info"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*data-psb="work-file-info"[^>]*open/);
    expect(html).toContain('文件与拍摄参数');

    // 修改 textValue 或 customFields 应触发脏标记
    const dirtyText = renderView({ ...CLEAN, textValue: '改后的说明' });
    expect(dirtyText).toContain('data-tone="dirty"');

    const dirtyFields = renderView({
      ...CLEAN,
      customFields: [{ key: 'year', label: '年份', value: '2027' }],
    });
    expect(dirtyFields).toContain('data-tone="dirty"');
  });

  it('照片信息友好展示 TIFF / HEIC 及全部 8 种相机 RAW 格式名', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['image/tiff', 'TIFF'],
      ['image/heic', 'HEIC'],
      ['image/x-adobe-dng', 'DNG (RAW)'],
      ['image/x-canon-cr2', 'Canon CR2'],
      ['image/x-canon-cr3', 'Canon CR3'],
      ['image/x-nikon-nef', 'Nikon NEF'],
      ['image/x-sony-arw', 'Sony ARW'],
      ['image/x-fuji-raf', 'Fujifilm RAF'],
      ['image/x-olympus-orf', 'Olympus ORF'],
      ['image/x-panasonic-rw2', 'Panasonic RW2'],
    ];
    for (const [mime, expectedLabel] of cases) {
      const html = renderView(CLEAN, 'zh-CN', {
        ...MEDIA,
        photo: { ...MEDIA.photo!, mime },
      });
      expect(html, mime).toContain(expectedLabel);
      expect(html, mime).not.toContain(`>${mime}<`);
    }
  });
});

describe('WorkEditorView 读取失败与语言', () => {
  it('loading：顶部工具条 + 读取中提示，不出现输入框与媒体台', () => {
    const html = renderView({ status: 'loading' }, 'zh-CN', undefined);
    expect(html).toContain(TEXT.loading);
    expect(html).toContain('data-psb="work-loading"');
    expect(html).toContain('href="#/media"');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('class="ed-hero-box"');
  });

  it('loadFailed：errorKind 文案 + 文件路径提示', () => {
    const html = renderView(
      {
        status: 'loadFailed',
        errorKind: 'precondition',
        path: 'content/works/01JD8Q2W3X4Y5Z6A7B8C9DZZZZ.md',
      },
      'zh-CN',
      undefined,
    );
    expect(html).toContain(TEXT.loadFailed);
    expect(html).toContain(TEXT.errorKinds.precondition);
    expect(html).toContain('content/works/01JD8Q2W3X4Y5Z6A7B8C9DZZZZ.md');
  });

  it('en 表：返回链接、徽章、按钮、脏标记与照片信息都应尊重 props.lang="en"', () => {
    const html = renderView({ ...CLEAN, title: '山径八帧（改）' }, 'en');
    expect(html).toContain('Back to Photos &amp; Works');
    expect(html).toContain('Single');
    expect(html).toContain('Unsaved changes');
    expect(html).toContain('>Save changes</span>');
    expect(html).toContain('Camera &amp; file details');
    expect(html).not.toContain('asset API');
    expect(html).not.toContain('返回照片与作品');
    expect(html).not.toContain('保存更改');
    expect(html).not.toContain('有未保存更改');
  });
});

describe('WorkEditorPage 容器（mock client）', () => {
  it('初渲是读取中；SSR 不等 promise，不出现输入框', () => {
    const html = renderToStaticMarkup(
      withImageStore(
        createElement(
          StudioClientContext.Provider,
          { value: createClientFixture() },
          createElement(WorkEditorPage, { workId: WORK_ID }),
        ),
      ),
    );
    expect(html).toContain(TEXT.loading);
    expect(html).toContain('data-psb="work-loading"');
    expect(html).not.toContain('<input');
  });

  it('WorkEditorView 对标准 7 项 EXIF 去重且保留扩展 EXIF 与手动参数', () => {
    const html = renderView(CLEAN, 'zh-CN', {
      ...MEDIA,
      photo: {
        ...MEDIA.photo!,
        params: [
          { key: 'camera', label: '相机', value: 'Nikon Z8', source: 'exif' },
          { key: 'whiteBalance', label: '白平衡', value: '日光', source: 'exif' },
          { key: 'film', label: '胶片模拟', value: '标准', source: 'manual' },
        ],
      },
    });
    expect(html.match(/Nikon Z8/gu)).toHaveLength(1);
    expect(html).toContain('白平衡');
    expect(html).toContain('日光');
    expect(html).toContain('胶片模拟');
  });
});
