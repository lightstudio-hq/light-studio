/**
 * 新建页面向导（Wave 12 S2，ADR-0056 / D-195）：纯函数模型 + Drawer 的 SSR。
 *
 * 模型覆盖：slug 各分支、标题字素（I-03）、地址格式 / 保留字 / 占用（I-01 / I-02，
 * 复用 core-schema 权威）、排序解析、I-07 前缀、三步门禁与服务端失败映射。
 * SSR 覆盖：三步呈现、首页恒置灰、详情预设已存在置灰、错误文案与提交禁用。
 */
import { describe, expect, it } from 'vitest';

import { createElement, renderToStaticMarkup } from '../../../../apps/studio/src/ui/testing.js';
import { zhCNMessages } from '../../../../apps/studio/src/ui/app/messages.js';
import { PageCreatePanel } from '../../../../apps/studio/src/ui/features/page-create/PageCreateDrawer.js';
import {
  addressIssue,
  canSubmitPageCreate,
  createFailureTarget,
  hasAddressPrefixIssue,
  PAGE_CREATE_RECIPES,
  initialPageCreateDraft,
  recipeModulesRaw,
  isTitleValid,
  parseOrder,
  slugifyTitle,
  stepOneReady,
  stepTwoReady,
} from '../../../../apps/studio/src/ui/features/page-create/page-create-model.js';
import type { PageCreateDraft } from '../../../../apps/studio/src/ui/features/page-create/page-create-model.js';

describe('page-create-model：slug 与标题', () => {
  it('slugifyTitle：小写、空白与下划线转连字符、合并连续、去首尾', () => {
    expect(slugifyTitle('My New Page')).toBe('my-new-page');
    expect(slugifyTitle('  hello__world  ')).toBe('hello-world');
    expect(slugifyTitle('A--B')).toBe('a-b');
    expect(slugifyTitle('-lead-')).toBe('lead');
    expect(slugifyTitle('照片页')).toBe(''); // 非拉丁标题推导为空：由用户手填
    expect(slugifyTitle('Photo 页')).toBe('photo');
  });

  it('isTitleValid：trim 后 1–20 个字素（ZWJ 家庭 emoji 按一个算）', () => {
    expect(isTitleValid('  ')).toBe(false);
    expect(isTitleValid('山门')).toBe(true);
    expect(isTitleValid('a'.repeat(20))).toBe(true);
    expect(isTitleValid('a'.repeat(21))).toBe(false);
    expect(isTitleValid('👨‍👩‍👧'.repeat(20))).toBe(true); // 20 个家庭字素恰好上限
    expect(isTitleValid('👨‍👩‍👧'.repeat(20) + 'a')).toBe(false); // 21 个
  });
});

describe('page-create-model：地址与排序校验', () => {
  it('addressIssue：格式 → 保留字（大小写不敏感）→ 占用，按序判', () => {
    expect(addressIssue('studio-x', ['taken'])).toBe(null);
    expect(addressIssue('Bad_Address', [])).toBe('format');
    expect(addressIssue('', [])).toBe('format');
    expect(addressIssue('a'.repeat(61), [])).toBe('format');
    expect(addressIssue('about', [])).toBe('reserved');
    expect(addressIssue('portfolio', ['portfolio'])).toBe('taken');
    // 大写输入先撞格式（I-02 只允许小写）；保留字的大小写不敏感比对是防御层，
    // 正常路径永远先过格式这关。
    expect(addressIssue('WORKS', [])).toBe('format');
  });

  it('parseOrder：空 = 末尾（undefined）；非负整数有效；其余 invalid', () => {
    expect(parseOrder('')).toBeUndefined();
    expect(parseOrder('  ')).toBeUndefined();
    expect(parseOrder('0')).toBe(0);
    expect(parseOrder('12')).toBe(12);
    expect(parseOrder('1.5')).toBe('invalid');
    expect(parseOrder('-1')).toBe('invalid');
    expect(parseOrder('abc')).toBe('invalid');
  });

  it('hasAddressPrefixIssue：父页有地址时子页地址必须以「父页地址/」开头', () => {
    expect(hasAddressPrefixIssue('portfolio/child', 'portfolio')).toBe(false);
    expect(hasAddressPrefixIssue('works/child', 'portfolio')).toBe(true);
    expect(hasAddressPrefixIssue('anything', undefined)).toBe(false);
  });
});

describe('page-create-model：步骤门禁', () => {
  const taken = ['index', 'portfolio'];

  it('步 1 需选类型；步 2 需标题有效 + 地址非空且校验全过', () => {
    expect(stepOneReady(initialPageCreateDraft())).toBe(false);
    const chosen: PageCreateDraft = { ...initialPageCreateDraft(), kind: 'custom' };
    expect(stepOneReady(chosen)).toBe(true);
    expect(stepTwoReady(chosen, taken)).toBe(false); // 标题与地址都空
    const filled = { ...chosen, title: '新页', address: 'new-page' };
    expect(stepTwoReady(filled, taken)).toBe(true);
    expect(stepTwoReady({ ...filled, address: 'portfolio' }, taken)).toBe(false); // 占用
    expect(stepTwoReady({ ...filled, title: '' }, taken)).toBe(false);
  });

  it('提交门禁：三步全过 + order 合法 + I-07 前缀满足', () => {
    const base: PageCreateDraft = {
      ...initialPageCreateDraft(),
      kind: 'custom',
      title: '新页',
      address: 'new-page',
    };
    expect(canSubmitPageCreate(base, taken, undefined)).toBe(true);
    expect(canSubmitPageCreate({ ...base, orderText: 'x' }, taken, undefined)).toBe(false);
    expect(canSubmitPageCreate(base, taken, 'portfolio')).toBe(false); // I-07 前缀不满足
    expect(
      canSubmitPageCreate({ ...base, address: 'portfolio/new-page' }, taken, 'portfolio'),
    ).toBe(true);
  });
});

describe('page-create-model：服务端失败映射', () => {
  it('usage 按 arg 落字段；三个 precondition token 各归其位；其余横幅', () => {
    expect(createFailureTarget({ errorKind: 'usage', usage: { arg: 'title' } })).toBe('title');
    expect(createFailureTarget({ errorKind: 'usage', usage: { arg: 'address' } })).toBe('address');
    expect(createFailureTarget({ errorKind: 'usage', usage: { arg: 'order' } })).toBe('order');
    expect(createFailureTarget({ errorKind: 'usage', usage: { arg: 'kind' } })).toBe('banner');
    expect(
      createFailureTarget({
        errorKind: 'precondition',
        precondition: { reason: 'duplicate-address' },
      }),
    ).toBe('address');
    expect(
      createFailureTarget({
        errorKind: 'precondition',
        precondition: { reason: 'detail-preset-exists' },
      }),
    ).toBe('detailPreset');
    expect(
      createFailureTarget({
        errorKind: 'precondition',
        precondition: { reason: 'invalid-parent' },
      }),
    ).toBe('parentId');
    expect(
      createFailureTarget({ errorKind: 'precondition', precondition: { reason: 'other' } }),
    ).toBe('banner');
    expect(createFailureTarget({ errorKind: 'env' })).toBe('banner');
  });
});

describe('PageCreatePanel（renderToStaticMarkup，Portal 外的纯内容）', () => {
  const TEXT = zhCNMessages.pageCreate;

  const callbacks = {
    onKind: () => undefined,
    onTitleChange: () => undefined,
    onAddressChange: () => undefined,
    onParentChange: () => undefined,
    onOrderChange: () => undefined,
    onNavigationChange: () => undefined,
    onNext: () => undefined,
    onBack: () => undefined,
    onCancel: () => undefined,
    onSubmit: () => undefined,
  };

  function render(overrides: Partial<Parameters<typeof PageCreatePanel>[0]> = {}): string {
    return renderToStaticMarkup(
      createElement(PageCreatePanel, {
        step: 0,
        draft: initialPageCreateDraft(),
        errors: { title: false, address: null, order: false, prefix: false },
        busy: false,
        failureField: null,
        detailPresetExists: false,
        parentOptions: [{ id: 'root', label: TEXT.parentRoot }],
        parentAddress: undefined,
        sourceLocale: 'zh-CN',
        callbacks,
        ...overrides,
      }),
    );
  }

  it('步 1：四张可选卡（移除不可选首页灰卡）；未选类型时下一步禁用', () => {
    const html = render();
    expect(html).toContain('data-psb="page-create-kind"');
    expect(html).not.toContain('data-kind="home"');
    expect(html).toContain(TEXT.cards.about.title);
    expect(html).toContain(TEXT.cards.gallery.title);
    expect(html).toContain(TEXT.cards['detail-preset'].title);
    expect(html).toContain(TEXT.cards.custom.title);
    expect(html).not.toContain(TEXT.modulesHint);
    expect(html).not.toContain(TEXT.cards.about.modules);
    // 未选类型：下一步禁用
    expect(html).toContain('data-psb="page-create-next"');
    expect(html).toContain('disabled');
  });

  it('详情预设已存在：该卡置灰并给出原因（I-09）', () => {
    const html = render({ detailPresetExists: true });
    const detail = html.slice(html.indexOf('data-kind="detail-preset"'));
    expect(detail).toContain('disabled');
    expect(detail.slice(0, detail.indexOf('</button>'))).toContain(TEXT.detailPresetExists);
  });

  it('步 2：标题与地址输入；标题无效时给文案、下一步禁用', () => {
    const html = render({
      step: 1,
      draft: { ...initialPageCreateDraft(), kind: 'custom', title: '', address: '' },
      errors: { title: true, address: 'empty', order: false, prefix: false },
    });
    expect(html).toContain('id="page-create-title"');
    expect(html).toContain('data-psb="address-input"');
    expect(html).toContain(TEXT.titleInvalid);
    expect(html).toContain(TEXT.addressInvalid);
    expect(html).toContain('data-psb="page-create-next"');
    const next = html.slice(html.indexOf('data-psb="page-create-next"'));
    expect(next).toContain('disabled');
  });

  it('步 3：父页下拉、排序输入、导航勾选（默认不勾）与提交按钮', () => {
    const html = render({
      step: 2,
      draft: { ...initialPageCreateDraft(), kind: 'custom', title: '新页', address: 'new-page' },
      parentOptions: [
        { id: 'root', label: TEXT.parentRoot },
        { id: '01JD8Q2W3X4Y5Z6A7B8C9DP002', label: '展列' },
      ],
    });
    expect(html).toContain('id="page-create-parent"');
    expect(html).toContain('id="page-create-order"');
    expect(html).toContain(TEXT.navigationLabel);
    expect(html).toContain(TEXT.navigationHint);
    expect(html).toContain('data-psb="page-create-submit"');
    // 默认不勾「加入导航」（M05-R02），统一使用 @psb/ui-kit <Switch>
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).not.toContain('aria-checked="true"');
  });

  it('I-07 前缀不满足：本步给前缀提示并禁用提交', () => {
    const html = render({
      step: 2,
      draft: { ...initialPageCreateDraft(), kind: 'custom', title: '子页', address: 'works/child' },
      errors: { title: false, address: null, order: false, prefix: true },
      parentAddress: 'portfolio',
    });
    expect(html).toContain('父页地址开头');
    const submit = html.slice(html.indexOf('data-psb="page-create-submit"'));
    expect(submit).toContain('disabled');
  });
});

/* ------------------------------------------------------------------ */
/* W12 S10 配方与模板联动（模型纯函数 + SSR 渲染）                          */
/* ------------------------------------------------------------------ */

describe('W12 S10 配方（page-create-model）', () => {
  it('PAGE_CREATE_RECIPES：按任务书 §2.9 的四类序列', () => {
    expect(PAGE_CREATE_RECIPES.about).toEqual(['section', 'section']);
    expect(PAGE_CREATE_RECIPES.gallery).toEqual(['catalog', 'gallery']);
    expect(PAGE_CREATE_RECIPES['detail-preset']).toEqual([]);
    expect(PAGE_CREATE_RECIPES.custom).toEqual(['section']);
  });

  it('recipeModulesRaw：空模块序列（标题一律空串，不代写任何会印在站上的字）', () => {
    const about = recipeModulesRaw('about');
    expect(about.length).toBe(2);
    expect(about[0]).toEqual({
      type: 'section',
      title: '',
      intro: {},
      source: { mode: 'fixed', workIds: [] },
    });
    const gallery = recipeModulesRaw('gallery');
    expect(gallery[0]).toEqual({ type: 'catalog', entries: [] });
    expect(gallery[1]).toEqual({
      type: 'gallery',
      title: '',
      source: { mode: 'fixed', workIds: [] },
    });
    expect(recipeModulesRaw('detail-preset')).toEqual([]);
  });
});

describe('W12 S10 配方卡片与模板能力（SSR 渲染）', () => {
  function renderPanel(props: Partial<Parameters<typeof PageCreatePanel>[0]> = {}): string {
    return renderToStaticMarkup(
      createElement(PageCreatePanel, {
        step: 0,
        draft: { ...initialPageCreateDraft(), kind: null },
        errors: { title: false, address: null, order: false, prefix: false },
        busy: false,
        failureField: null,
        detailPresetExists: false,
        parentOptions: [{ id: 'root', label: '根级' }],
        parentAddress: undefined,
        sourceLocale: 'zh-CN',
        callbacks: {
          onKind: () => undefined,
          onTitleChange: () => undefined,
          onAddressChange: () => undefined,
          onParentChange: () => undefined,
          onOrderChange: () => undefined,
          onNavigationChange: () => undefined,
          onNext: () => undefined,
          onBack: () => undefined,
          onCancel: () => undefined,
          onSubmit: () => undefined,
        },
        ...props,
      }),
    );
  }

  it('步 1 卡面：不包含配方 chips，只展示简洁类型标题与说明', () => {
    const out = renderPanel();
    expect(out).not.toContain('data-psb="page-create-recipe"');
    expect(out).toContain('data-kind="about"');
    expect(out).toContain('data-kind="gallery"');
    expect(out).toContain('data-kind="custom"');
  });

  it('步 1 卡面：仅渲染可新建类型并显示简洁一句话描述', () => {
    const out = renderPanel();
    expect(out).not.toContain('data-kind="home"');
    expect(out).not.toContain('无模块（由模板渲染）');
    expect(out).toContain('单件作品的共用详情页版式。');
  });
});

describe('W12 S10 追拍：配方套用失败的行内提示（SSR 渲染）', () => {
  // 与上方 PageCreatePanel describe 的 render 同款（该助手作用域在彼 describe 内）。
  function renderLocal(overrides: Partial<Parameters<typeof PageCreatePanel>[0]> = {}): string {
    return renderToStaticMarkup(
      createElement(PageCreatePanel, {
        step: 0,
        draft: initialPageCreateDraft(),
        errors: { title: false, address: null, order: false, prefix: false },
        busy: false,
        failureField: null,
        detailPresetExists: false,
        parentOptions: [{ id: 'root', label: '根级' }],
        parentAddress: undefined,
        sourceLocale: 'zh-CN',
        callbacks: {
          onKind: () => undefined,
          onTitleChange: () => undefined,
          onAddressChange: () => undefined,
          onParentChange: () => undefined,
          onOrderChange: () => undefined,
          onNavigationChange: () => undefined,
          onNext: () => undefined,
          onBack: () => undefined,
          onCancel: () => undefined,
          onSubmit: () => undefined,
        },
        ...overrides,
      }),
    );
  }

  it('recipeFailed 给提示与「继续前往搭建器」，且下一步禁用（页面已创建，防重复提交）', () => {
    const html = renderLocal({
      recipeFailure: { id: '01JD8Q2W3X4Y5Z6A7B8C9DT001' },
      onProceedAfterRecipeFailure: () => undefined,
    });
    expect(html).toContain('data-testid="page-create-recipe-failed"');
    expect(html).toContain('页面已创建，但自动插入的空板块没有保存成功');
    expect(html).toContain('继续前往搭建器');
    expect(new RegExp('<button[^>]*data-psb="page-create-next"[^>]*>').exec(html)?.[0]).toContain(
      'disabled',
    );
    expect(html).toContain('data-psb="page-create-recipe-proceed"');

    // V2-06：步 3 且处于 recipeFailure 时，抽屉内严格最多 1 个主按钮
    const step3Html = renderLocal({
      step: 2,
      recipeFailure: { id: '01JD8Q2W3X4Y5Z6A7B8C9DT001' },
      onProceedAfterRecipeFailure: () => undefined,
    });
    const primaryMatches = step3Html.match(/psb-button--primary/gu) ?? [];
    expect(primaryMatches).toHaveLength(1);
  });

  it('正常流不渲染失败提示', () => {
    const html = renderLocal();
    expect(html).not.toContain('data-testid="page-create-recipe-failed"');
  });

  it('busy 提交期间禁用返回、取消与提交按钮防止竞态关闭或重复提交', () => {
    const html = renderLocal({
      step: 2,
      busy: true,
      draft: {
        ...initialPageCreateDraft(),
        kind: 'gallery',
        title: '新作',
        address: 'new-work',
      },
    });
    const actionsSection = html.slice(html.indexOf('psb-page-create-actions'));
    const disabledButtons = actionsSection.match(/<button[^>]*disabled=""/gu) ?? [];
    expect(disabledButtons).toHaveLength(3);
    const orderTag = /<input[^>]*id="page-create-order"[^>]*>/u.exec(html)?.[0] ?? '';
    expect(orderTag).toContain('disabled=""');
    const navSwitchTag = /<[^>]*data-psb="page-create-navigation"[^>]*>/u.exec(html)?.[0] ?? '';
    expect(navSwitchTag).toContain('aria-disabled="true"');
  });
});
