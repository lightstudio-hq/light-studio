/**
 * U-：组照编辑（Wave 4 S3 / B1 S3-C，renderToStaticMarkup + 纯函数，纯 props 驱动）。
 *
 * 任务书 S3 验收的三条主轴都在这里：
 * - 建组后的编辑面：1.5fr/1fr 网格、成员有序列表按顺序渲染、94×115 缩略图、
 *   序号与「3 / 8」位置提示、封面单选；
 * - 换封面：`setCover` / `buildPatch` 只把 `coverAssetId` 变更写进补丁（顶层
 *   字段替换语义下，未改的键不覆盖），视图给出「跟随首张」出口；
 * - 移出到最后一张：`canRemoveMember` 在剩一张时为 false，视图禁用移出按钮并
 *   给提示；移出的成员是封面时封面回落「跟随首张」（不发 cover ∉ members 的补丁）。
 *
 * 输入与点击的交互归 e2e（D-112），与 work-editor / library 两页同款分工；
 * 解散的确认框走 Base UI Portal，SSR 不出内容，开态结构由 e2e 验证。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { SeriesEditorView } from '../../../../apps/studio/src/ui/features/series-editor/SeriesEditorView.js';
import type {
  DissolveState,
  SeriesEditorViewProps,
  SeriesEditorViewState,
} from '../../../../apps/studio/src/ui/features/series-editor/SeriesEditorView.js';
import {
  SERIES_RESCAN_EXIF_TEXT,
  buildPatch,
  canRemoveMember,
  coverFollowsFirst,
  draftFromFrontmatter,
  draftFromWorkContent,
  formatSeriesRescanExifMessage,
  isDirty,
  memberLabel,
  moveMember,
  removeMember,
  setCover,
  setCustomFields,
  setSceneNote,
} from '../../../../apps/studio/src/ui/features/series-editor/series-editor-model.js';
import type { SeriesDraft } from '../../../../apps/studio/src/ui/features/series-editor/series-editor-model.js';
import { interpolate, zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import { withImageStore } from './image-store-fixture.js';

const TEXT = zhCNMessages.series;

const ASSET_A = '01JCQK5M7N9P2R4T6V8W0X2ZA1';
const ASSET_B = '01JCQK5M7N9P2R4T6V8W0X2ZB2';
const ASSET_C = '01JCQK5M7N9P2R4T6V8W0X2ZC3';

const ASSETS = [
  { id: ASSET_A, title: '潮汐之间 01' },
  { id: ASSET_B, title: '潮汐之间 02' },
  { id: ASSET_C, title: '巷口' },
];

const DRAFT: SeriesDraft = {
  title: '潮汐之间',
  members: [ASSET_A, ASSET_B, ASSET_C],
  coverAssetId: null,
};

function readyState(
  overrides: Partial<Extract<SeriesEditorViewState, { status: 'ready' }>> = {},
): SeriesEditorViewState {
  return {
    status: 'ready',
    draft: DRAFT,
    saved: DRAFT,
    saving: false,
    outcome: null,
    dissolve: { phase: 'idle' },
    ...overrides,
  };
}

function baseProps(
  state: SeriesEditorViewState = readyState(),
  overrides: Partial<SeriesEditorViewProps> = {},
): SeriesEditorViewProps {
  return {
    state,
    assets: ASSETS,
    onTitleChange: () => undefined,
    onMoveMember: () => undefined,
    onSetCover: () => undefined,
    onCoverFollowsFirst: () => undefined,
    onRemoveMember: () => undefined,
    onSave: () => undefined,
    onArmDissolve: () => undefined,
    onCancelDissolve: () => undefined,
    onDissolve: () => undefined,
    ...overrides,
  };
}

function renderView(props: SeriesEditorViewProps): string {
  return renderToStaticMarkup(withImageStore(createElement(SeriesEditorView, props)));
}

function buttonTags(html: string, hook: string): string[] {
  return [...html.matchAll(new RegExp(`<button[^>]*data-psb="${hook}"[^>]*>`, 'g'))].map(
    (match) => match[0],
  );
}

function buttonsByAria(html: string, label: string): string[] {
  return [...html.matchAll(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`, 'g'))].map(
    (match) => match[0],
  );
}

function buttonsByText(html: string, text: string): string[] {
  return [...html.matchAll(new RegExp(`<button[^>]*>${text}</button>`, 'g'))].map(
    (match) => match[0],
  );
}

describe('编辑面骨架（1:1 原型顶部工具条 + 成员卡片网格 + 信息卡）', () => {
  it('顶部工具条、返回照片与作品、成员网格与信息表单同时在场', () => {
    const html = renderView(baseProps());
    expect(html).toContain('data-psb="series-editor"');
    expect(html).toContain('data-psb="series-editor-toolbar"');
    expect(html).toContain('data-psb="series-back"');
    expect(html).toContain('href="#/media"');
    expect(html).toContain('返回照片与作品');
    expect(html).toContain('data-psb="series-save-status"');
    expect(html).toContain('data-psb="series-save"');
    expect(html).toContain('>保存更改</span>');
    expect(html).toContain('data-psb="series-members-grid"');
    expect(html).toContain(interpolate(TEXT.membersHeading, { count: 3 }));
    expect(html).toContain('data-psb="series-title-input"');
  });

  it('顶部工具条标题：就绪显示草稿标题，空标题用「未命名作品」，读取中提示正在读取', () => {
    const html = renderView(baseProps());
    expect(html).toContain('href="#/media"');
    expect(html).toContain('>潮汐之间</h1>');

    const empty = renderView(baseProps(readyState({ draft: { ...DRAFT, title: '' } })));
    expect(empty).toContain('>未命名作品</h1>');

    const loading = renderView(baseProps({ status: 'loading' }));
    expect(loading).toContain(`>${TEXT.loading}</h1>`);
  });

  it('成员按顺序渲染：序号 #1..#3、缩略图、组照数量徽章与标题', () => {
    const html = renderView(baseProps());
    expect(html.match(/data-psb="series-member"/g)).toHaveLength(3);
    expect(html.match(/class="ed-series-thumb"/g)).toHaveLength(3);
    // SSR 不跑 effect，取图 URL 恒为 null → 三张都走占位（e2e 验真图）
    expect(html.match(/class="media-card-placeholder"/g)).toHaveLength(3);

    const first = html.indexOf('潮汐之间 01');
    const second = html.indexOf('潮汐之间 02');
    const third = html.indexOf('巷口');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(third);

    expect(html).toContain('>#1<');
    expect(html).toContain('>#2<');
    expect(html).toContain('>#3<');
    expect(html).toContain(interpolate(TEXT.membersHeading, { count: 3 }));
    expect(html).toContain(interpolate(TEXT.memberCountBadge, { count: 3 }));
  });

  it('首张前移、末张后移禁用；跟随首张时仍可显式钉选首张为封面，钉选后该张禁用（W-54）', () => {
    const html = renderView(baseProps());
    const ups = buttonsByAria(html, '前移');
    const downs = buttonsByAria(html, '后移');
    const removes = buttonsByAria(html, '移出组照');
    const covers = buttonsByText(html, '设为封面');
    expect(ups).toHaveLength(3);
    expect(downs).toHaveLength(3);
    expect(removes).toHaveLength(3);
    expect(covers).toHaveLength(3);
    expect(ups.filter((tag) => tag.includes('disabled'))).toHaveLength(1);
    expect(downs.filter((tag) => tag.includes('disabled'))).toHaveLength(1);
    expect(removes.filter((tag) => tag.includes('disabled'))).toHaveLength(0);
    // coverAssetId === null 时首张尚未显式钉死，3 张都可点击「设为封面」以显式锁定封面
    expect(covers.filter((tag) => tag.includes('disabled'))).toHaveLength(0);
    expect(buttonTags(html, 'series-cover-follows-first')[0]).toContain('disabled');
    expect(buttonTags(html, 'series-save')[0]).toContain('disabled');
    expect(html.split('disabled').length - 1).toBe(4);

    // 显式把首张钉为封面后，首张「设为封面」禁用、「跟随首张」启用
    const pinnedFirst = renderView(
      baseProps(readyState({ draft: { ...DRAFT, coverAssetId: ASSET_A } })),
    );
    expect(
      buttonsByText(pinnedFirst, '设为封面').filter((tag) => tag.includes('disabled')),
    ).toHaveLength(1);
    expect(buttonTags(pinnedFirst, 'series-cover-follows-first')[0]).not.toContain('disabled');
  });

  it('读取中 / 读取失败两种局面各有状态，不渲染输入框', () => {
    const loading = renderView(baseProps({ status: 'loading' }));
    expect(loading).toContain(TEXT.loading);
    expect(loading).toContain('data-psb="series-loading"');
    expect(loading).not.toContain('data-psb="series-title-input"');

    const failed = renderView(
      baseProps({
        status: 'loadFailed',
        errorKind: 'precondition',
        path: 'content/works/01JCQK5M7N9P2R4T6V8W0X2ZA1.md',
      }),
    );
    expect(failed).toContain(TEXT.loadFailed);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('content/works/01JCQK5M7N9P2R4T6V8W0X2ZA1.md');
    expect(failed).not.toContain('data-psb="series-title-input"');
  });

  it('成员为空的坏文件也能进编辑面：空提示 + 跟随首张禁用（已是默认）', () => {
    const emptyDraft: SeriesDraft = { ...DRAFT, members: [] };
    const html = renderView(baseProps(readyState({ draft: emptyDraft, saved: emptyDraft })));
    expect(html).toContain(TEXT.membersEmpty);
    expect(html.match(/data-psb="series-member"/g)).toBeNull();
    expect(buttonTags(html, 'series-cover-follows-first')[0]).toContain('disabled');
  });
});

describe('封面（卡片封面标记 + 跟随首张）', () => {
  it('钉住封面时该成员带 data-cover="true" 与封面角标，跟随首张按钮启用', () => {
    const html = renderView(baseProps(readyState({ draft: { ...DRAFT, coverAssetId: ASSET_B } })));
    expect(html.match(/data-cover="true"/g)).toHaveLength(1);
    const memberCard = html.match(
      new RegExp(`<li[^>]*data-psb="series-member"[^>]*data-psb-id="${ASSET_B}"[^>]*>`),
    )?.[0];
    expect(memberCard).toContain('data-cover="true"');
    expect(buttonTags(html, 'series-cover-follows-first')[0]).not.toContain('disabled');
    expect(html).toContain('class="ed-series-cover-badge">封面<');
  });

  it('未钉封面时默认首张为封面，跟随首张按钮禁用', () => {
    const html = renderView(baseProps());
    expect(html.match(/data-cover="true"/g)).toHaveLength(1);
    const firstCard = html.match(
      new RegExp(`<li[^>]*data-psb="series-member"[^>]*data-psb-id="${ASSET_A}"[^>]*>`),
    )?.[0];
    expect(firstCard).toContain('data-cover="true"');
    expect(buttonTags(html, 'series-cover-follows-first')[0]).toContain('disabled');
  });

  it('setCover 把封面钉到成员上；buildPatch 只含 coverAssetId', () => {
    const next = setCover(DRAFT, ASSET_C);
    expect(next.coverAssetId).toBe(ASSET_C);
    expect(isDirty(next, DRAFT)).toBe(true);
    expect(buildPatch(next, DRAFT)).toEqual({ coverAssetId: ASSET_C });
  });

  it('封面跟随首张（null）与「null → 有值」两个方向的补丁都正确', () => {
    const pinned: SeriesDraft = { ...DRAFT, coverAssetId: ASSET_A };
    expect(buildPatch(coverFollowsFirst(pinned), pinned)).toEqual({ coverAssetId: null });
    expect(buildPatch(pinned, DRAFT)).toEqual({ coverAssetId: ASSET_A });
  });

  it('setCover 对不在成员里的 id 原样返回（界面不发非法封面）', () => {
    expect(setCover(DRAFT, '01JCQK5M7N9P2R4T6V8W0X2ZZZ')).toBe(DRAFT);
  });
});

describe('标题字素计数与保存条', () => {
  it('标题实时计数 n / 20；超限给错误、标红并禁用保存', () => {
    const short = renderView(
      baseProps(
        readyState({ draft: { ...DRAFT, title: '潮汐' }, saved: { ...DRAFT, title: '潮汐' } }),
      ),
    );
    expect(short).toContain('>2 / 20<');
    expect(short).not.toContain('data-over="true"');

    const overTitle = '一二三四五六七八九十一二三四五六七八九十一';
    const over = renderView(baseProps(readyState({ draft: { ...DRAFT, title: overTitle } })));
    expect(over).toContain('>21 / 20<');
    expect(over).toContain('data-over="true"');
    expect(over).toContain(interpolate(TEXT.titleLimit, { limit: 20 }));
    expect(over).toContain('aria-invalid="true"');
    expect(buttonTags(over, 'series-save')[0]).toContain('disabled');
  });

  it('保存条按 clean / dirty / saving / savedAt / failed 切换', () => {
    const clean = renderView(baseProps());
    expect(clean).toContain('data-tone="idle"');
    expect(clean).toContain('已同步');

    const dirty = renderView(baseProps(readyState({ draft: { ...DRAFT, title: '改名' } })));
    expect(dirty).toContain('data-tone="dirty"');
    expect(dirty).toContain('有未保存更改');
    expect(buttonTags(dirty, 'series-save')[0]).not.toContain('disabled');

    const saving = renderView(
      baseProps(readyState({ draft: { ...DRAFT, title: '改名' }, saving: true })),
    );
    expect(saving).toContain('正在保存…');
    expect(buttonTags(saving, 'series-save')[0]).toContain('disabled');

    const saved = renderView(baseProps(readyState({ savedAt: '09:41' })));
    expect(saved).toContain('data-tone="ok"');
    expect(saved).toContain(interpolate(TEXT.savedAt, { time: '09:41' }));

    const failed = renderView(
      baseProps(
        readyState({
          draft: { ...DRAFT, title: '改名' },
          outcome: { kind: 'failed', errorKind: 'schema' },
        }),
      ),
    );
    expect(failed).toContain('data-tone="error"');
    expect(failed).toContain('data-psb="series-save-error"');
    expect(failed).toContain(TEXT.saveFailed);
    expect(failed).toContain(TEXT.errorKinds.schema);
    expect(failed).toContain('role="alert"');
  });
});

describe('移出与解散', () => {
  it('剩一张时 canRemoveMember 为 false，视图禁用移出并给提示；多张时不禁用', () => {
    expect(canRemoveMember([ASSET_A])).toBe(false);
    expect(canRemoveMember([ASSET_A, ASSET_B])).toBe(true);

    const one: SeriesDraft = { ...DRAFT, members: [ASSET_A] };
    const html = renderView(baseProps(readyState({ draft: one, saved: one })));
    expect(html).toContain(TEXT.removeLastHint);
    expect(buttonsByAria(html, '移出组照')[0]).toContain('disabled');
    expect(html).toContain(`title="${TEXT.removeLastHint}"`);

    const twoDraft: SeriesDraft = { ...DRAFT, members: [ASSET_A, ASSET_B] };
    const two = renderView(baseProps(readyState({ draft: twoDraft, saved: twoDraft })));
    expect(two).not.toContain(TEXT.removeLastHint);
    expect(buttonsByAria(two, '移出组照')[0]).not.toContain('disabled');
  });

  it('removeMember 移出普通成员只改 members；移出的是封面时封面回落 null（跟随首张）', () => {
    const pinned: SeriesDraft = { ...DRAFT, coverAssetId: ASSET_B };
    const plain = removeMember(DRAFT, ASSET_B);
    expect(plain.members).toEqual([ASSET_A, ASSET_C]);
    expect(plain.coverAssetId).toBeNull();

    const coverRemoved = removeMember(pinned, ASSET_B);
    expect(coverRemoved.members).toEqual([ASSET_A, ASSET_C]);
    expect(coverRemoved.coverAssetId).toBeNull();
    // 补丁同时带 members 与 coverAssetId，服务端一次落盘
    expect(buildPatch(coverRemoved, pinned)).toEqual({
      members: [ASSET_A, ASSET_C],
      coverAssetId: null,
    });
    expect(removeMember(DRAFT, '01JCQK5M7N9P2R4T6V8W0X2ZZZ')).toBe(DRAFT);
  });

  it('解散区：idle 有入口；armed / running 禁用入口；failed 列出引用文件', () => {
    const idle = renderView(baseProps());
    expect(idle).toContain(TEXT.dissolveHeading);
    expect(idle).not.toContain(TEXT.dissolveHint);
    expect(buttonTags(idle, 'series-dissolve-trigger')).toHaveLength(1);
    expect(buttonTags(idle, 'series-dissolve-trigger')[0]).not.toContain('disabled');

    const armed = renderView(
      baseProps(readyState({ dissolve: { phase: 'armed' } satisfies DissolveState })),
    );
    expect(buttonTags(armed, 'series-dissolve-trigger')[0]).toContain('disabled');

    const running = renderView(
      baseProps(readyState({ dissolve: { phase: 'running' } satisfies DissolveState })),
    );
    expect(running).toContain(TEXT.dissolving);
    expect(buttonTags(running, 'series-dissolve-trigger')[0]).toContain('disabled');

    const blocked = renderView(
      baseProps(
        readyState({
          dissolve: {
            phase: 'failed',
            errorKind: 'precondition',
            paths: ['content/pages/01JCQK5M7N9P2R4T6V8W0X2ZP1.md'],
          } satisfies DissolveState,
        }),
      ),
    );
    expect(blocked).toContain(TEXT.dissolveBlocked);
    expect(blocked).toContain(TEXT.errorKinds.precondition);
    expect(blocked).toContain('content/pages/01JCQK5M7N9P2R4T6V8W0X2ZP1.md');
    expect(blocked).toContain('role="alert"');
  });
});

describe('草稿解析与顺序运算', () => {
  it('draftFromFrontmatter：组照读出草稿；kind 非 series 回 null', () => {
    expect(
      draftFromFrontmatter({ kind: 'series', title: 't', members: [ASSET_A], coverAssetId: null }),
    ).toEqual({
      title: 't',
      members: [ASSET_A],
      coverAssetId: null,
    });
    expect(draftFromFrontmatter({ kind: 'single', title: 't', assetId: ASSET_A })).toBeNull();
    // 宽容位：members 混入非字符串被滤掉、coverAssetId 非字符串按 null——
    // 有病的文件也能进编辑面去修（readWorkContent 不做 schema 校验的同款哲学）。
    expect(
      draftFromFrontmatter({ kind: 'series', members: [ASSET_A, 42], coverAssetId: 7 }),
    ).toEqual({ title: '', members: [ASSET_A], coverAssetId: null });
    expect(
      draftFromWorkContent({ id: 'w', frontmatter: { kind: 'series', members: [] }, body: '' }),
    ).toEqual({ title: '', members: [], coverAssetId: null });
  });

  it('moveMember：相邻交换；边界原样返回', () => {
    expect(moveMember(DRAFT.members, ASSET_B, 'up')).toEqual([ASSET_B, ASSET_A, ASSET_C]);
    expect(moveMember(DRAFT.members, ASSET_B, 'down')).toEqual([ASSET_A, ASSET_C, ASSET_B]);
    expect(moveMember(DRAFT.members, ASSET_A, 'up')).toEqual(DRAFT.members);
    expect(moveMember(DRAFT.members, ASSET_C, 'down')).toEqual(DRAFT.members);
  });

  it('memberLabel：素材列表有标题给标题，没有回落显示 id 原样', () => {
    expect(memberLabel(ASSETS, ASSET_A)).toBe('潮汐之间 01');
    expect(memberLabel(ASSETS, '01JCQK5M7N9P2R4T6V8W0X2ZZZ')).toBe('01JCQK5M7N9P2R4T6V8W0X2ZZZ');
  });

  it('isDirty 对顺序变化敏感；removeMember 对不存在的成员原样返回', () => {
    const swapped: SeriesDraft = { ...DRAFT, members: [ASSET_B, ASSET_A, ASSET_C] };
    expect(isDirty(swapped, DRAFT)).toBe(true);
    expect(isDirty(DRAFT, DRAFT)).toBe(false);
  });

  it('sceneNotes（纯 string）与 customFields 的草稿解析、修改、移出清理与增量补丁', () => {
    const loaded = draftFromFrontmatter({
      kind: 'series',
      title: '潮汐',
      members: [ASSET_A, ASSET_B],
      coverAssetId: null,
      sceneNotes: { [ASSET_A]: '日出前第一帧' },
      customFields: [{ key: 'camera', label: '机身', value: 'M11' }],
    });
    expect(loaded?.sceneNotes).toEqual({ [ASSET_A]: '日出前第一帧' });
    expect(loaded?.customFields).toEqual([{ key: 'camera', label: '机身', value: 'M11' }]);

    const noted = setSceneNote(DRAFT, ASSET_B, '海雾漫过堤岸');
    expect(isDirty(noted, DRAFT)).toBe(true);
    expect(buildPatch(noted, DRAFT)).toEqual({ sceneNotes: { [ASSET_B]: '海雾漫过堤岸' } });

    const cleared = setSceneNote(noted, ASSET_B, '');
    expect(isDirty(cleared, DRAFT)).toBe(false);

    // 移出成员时同步清理该成员的 sceneNote
    const removed = removeMember(noted, ASSET_B);
    expect(removed.sceneNotes).toEqual({});

    const fielded = setCustomFields(DRAFT, [{ key: 'year', label: '年份', value: '2026' }]);
    expect(isDirty(fielded, DRAFT)).toBe(true);
    expect(buildPatch(fielded, DRAFT)).toEqual({
      customFields: [{ key: 'year', label: '年份', value: '2026' }],
    });
  });

  it('视图渲染 sceneNotes 输入框、customFields、成员缩略图灯箱触发器、只读 EXIF（无 GPS）与折叠文件信息', () => {
    const html = renderView(
      baseProps(
        readyState({
          draft: {
            ...DRAFT,
            sceneNotes: { [ASSET_A]: '山脊晨雾' },
            customFields: [{ key: 'medium', label: '媒材', value: '收藏级微喷' }],
          },
        }),
        {
          assets: [
            {
              id: ASSET_A,
              title: '潮汐之间 01',
              path: 'assets/originals/a1.jpg',
              sha256: 'a'.repeat(64),
              exif: {
                capturedAt: '2026-06-01T06:00:00Z',
                camera: 'GFX 100S',
                lens: 'GF 45mm',
                focalLength: '45mm',
                aperture: 'f/4',
                shutter: '1/125s',
                iso: 200,
                location: { lat: 29.8683, lon: 121.544 },
                readOk: true,
              },
              locationName: { 'zh-CN': '宁波东钱湖' },
            },
            ...ASSETS.slice(1),
          ],
          onSceneNoteChange: () => undefined,
          onCustomFieldsChange: () => undefined,
        },
      ),
    );
    expect(buttonsByAria(html, '查看大图').length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('aria-label="当前照片旁白"');
    expect(html).toContain('value="山脊晨雾"');
    expect(html).toContain('data-psb="series-add-custom-field"');
    expect(html).toContain('class="ed-custom-row"');
    expect(html).toContain('value="收藏级微喷"');
    expect(html).toContain('GFX 100S');
    expect(html).toContain('宁波东钱湖');
    expect(html).not.toContain('29.8683');
    expect(html).not.toContain('121.544');
    expect(html).toMatch(/<details[^>]*data-psb="series-file-info"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*data-psb="series-file-info"[^>]*open/);
  });

  it('EXIF 重扫结果提示覆盖 zh-CN/zh-TW/en/ja 四语且无英文/简体回落', () => {
    const cjkOrKana = /[\u3040-\u30ff\u4e00-\u9fff]/u;
    for (const loc of ['zh-CN', 'zh-TW', 'en', 'ja'] as const) {
      expect(SERIES_RESCAN_EXIF_TEXT[loc].updated.trim().length).toBeGreaterThan(0);
      expect(SERIES_RESCAN_EXIF_TEXT[loc].failed.trim().length).toBeGreaterThan(0);
    }
    expect(formatSeriesRescanExifMessage('zh-TW', { ok: true, updated: 3 })).toContain('重新整理');
    expect(formatSeriesRescanExifMessage('zh-TW', { ok: false })).toContain('稍後再試');
    expect(formatSeriesRescanExifMessage('en', { ok: true, updated: 3 })).toBe(
      'Refreshed EXIF metadata (3 updated)',
    );
    expect(formatSeriesRescanExifMessage('ja', { ok: true, updated: 3 })).toContain('撮影情報');
    expect(formatSeriesRescanExifMessage('ja', { ok: false })).toMatch(cjkOrKana);
  });
});
