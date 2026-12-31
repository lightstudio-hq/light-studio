/**
 * 新建页面向导的容器（Wave 12 S2，ADR-0056 / D-195）：三步状态机 + 提交。
 *
 * 提交走 `client.createPage`（S1 已验收的路由：地址只写源语言、`order` 省略排
 * 末尾、`inNavigation: true` 同锁追加导航条目并回写）；usage / precondition 按
 * `createFailureTarget` 落到字段或步 1（detail-preset-exists），文案全部查
 * messages，不拼服务端 expected/received。成功后交给 `onCreated`（外层重拉
 * state 并跳到新页面的搭建器，焦点落标题输入框）。
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';

import { messages, useUiLanguage } from '../../app/messages.js';
import type { StudioClient } from '../../data/client.js';
import type { ApiFailure, PageSummaryView } from '../../data/types.js';
import { PageCreateDrawer } from './PageCreateDrawer.js';
import type { PageCreateDrawerProps } from './PageCreateDrawer.js';
import {
  addressIssue,
  canSubmitPageCreate,
  createFailureTarget,
  hasAddressPrefixIssue,
  initialPageCreateDraft,
  isTitleValid,
  parseOrder,
  recipeModulesRaw,
  slugifyTitle,
} from './page-create-model.js';
import type { CreateFailureTarget, PageCreateDraft } from './page-create-model.js';

export interface PageCreateWizardProps {
  readonly schemaVersion?: number;
  /** 提交走 client.createPage（宿主页面传入；SSR 单测不必包 context provider）。 */
  readonly client: StudioClient;
  readonly pages: readonly PageSummaryView[];
  /** `project.addresses`：源语言占用查重（I-01）与父页地址（I-07）。 */
  readonly addresses: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly sourceLocale: string;
  readonly open: boolean;
  readonly onClose: () => void;
  /** 创建成功（id 已落盘）：外层重拉 state 并跳转。 */
  readonly onCreated: (id: string) => void;
}

/** 页面在父页树里的深度（环与未知父按根处理）：父页下拉按它缩进。 */
function depthOf(pages: readonly PageSummaryView[], pageId: string): number {
  const byId = new Map(pages.map((page) => [page.id, page] as const));
  let depth = 0;
  let cursor = byId.get(pageId)?.parentId ?? null;
  const seen = new Set<string>([pageId]);
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    depth += 1;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return depth;
}

export function PageCreateWizard(props: PageCreateWizardProps): ReactElement {
  useUiLanguage();
  const client = props.client;
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<PageCreateDraft>(initialPageCreateDraft);
  const [busy, setBusy] = useState(false);
  const [failureField, setFailureField] = useState<CreateFailureTarget | null>(null);
  // 站长 2026-10-29 拍板：配方空模块写入失败时在向导里给行内提示（不再静默）——
  // 页面已创建成功，等用户点「继续」再进搭建器；重置与成功路径共用 reset()。
  const [recipeFailure, setRecipeFailure] = useState<{ readonly id: string } | null>(null);
  const aliveRef = useRef(true);
  const submittingRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const localeAddresses = props.addresses[props.sourceLocale] ?? {};
  const takenAddresses = Object.values(localeAddresses);
  const detailPresetExists = props.pages.some((page) => page.kind === 'detail-preset');
  const parentAddress = draft.parentId === null ? undefined : localeAddresses[draft.parentId];

  const reset = (): void => {
    setStep(0);
    setDraft(initialPageCreateDraft());
    setFailureField(null);
    setRecipeFailure(null);
  };

  const addressEmpty = draft.address === '';
  const addressError: PageCreateDrawerProps['errors']['address'] = addressEmpty
    ? 'empty'
    : addressIssue(draft.address, takenAddresses, { isChild: draft.parentId !== null });
  const errors = {
    title: !isTitleValid(draft.title),
    address: addressError,
    order: parseOrder(draft.orderText) === 'invalid',
    prefix: hasAddressPrefixIssue(draft.address, parentAddress),
  };

  const submit = (): void => {
    if (
      submittingRef.current ||
      busy ||
      !canSubmitPageCreate(draft, takenAddresses, parentAddress)
    ) {
      return;
    }
    submittingRef.current = true;
    setBusy(true);
    setFailureField(null);
    const order = parseOrder(draft.orderText);
    const chosenKind = draft.kind as NonNullable<PageCreateDraft['kind']>;
    void client
      .createPage({
        kind: chosenKind,
        title: draft.title,
        address: draft.address,
        parentId: draft.parentId,
        ...(order === undefined || order === 'invalid' ? {} : { order }),
        inNavigation: draft.inNavigation,
      })
      .then(
        (result) => {
          if (!aliveRef.current) {
            submittingRef.current = false;
            return;
          }
          if (result.ok) {
            const id = result.value.id;
            applyRecipeThen(id, chosenKind);
            return;
          }
          submittingRef.current = false;
          setBusy(false);
          const failure: ApiFailure = result;
          const target = createFailureTarget(failure);
          setFailureField(target);
          if (target === 'detailPreset') {
            setStep(0); // 详情预设已存在是类型步的事：拨回去给卡面上的置灰原因。
          }
        },
        () => {
          submittingRef.current = false;
          if (!aliveRef.current) return;
          setBusy(false);
          setFailureField('banner');
        },
      );
  };

  /**
   * 配方套用（任务书 §2.9）：创建成功后把配方的空模块序列写进 modules（独立一笔
   * savePage；失败不静默——留在向导给行内提示，由用户点「继续」收尾（站长
   * 2026-10-29 拍板）。等待套用落盘后再跳搭建器，避免读取与写入竞态。
   */
  const applyRecipeThen = (id: string, kind: NonNullable<PageCreateDraft['kind']>): void => {
    const finish = (): void => {
      submittingRef.current = false;
      if (!aliveRef.current) return;
      setBusy(false);
      reset();
      props.onClose();
      props.onCreated(id);
    };
    if (props.schemaVersion === 2) {
      finish();
      return;
    }
    const modules = recipeModulesRaw(kind);
    if (modules.length === 0) {
      finish();
      return;
    }
    void client.savePage(id, { modules }).then(
      (res) => {
        if (!aliveRef.current) {
          submittingRef.current = false;
          return;
        }
        if (res.ok) {
          finish();
        } else {
          submittingRef.current = false;
          setBusy(false);
          setRecipeFailure({ id });
        }
      },
      () => {
        // 页面已在盘上，不重复创建：留在向导里给行内提示。
        submittingRef.current = false;
        if (!aliveRef.current) return;
        setBusy(false);
        setRecipeFailure({ id });
      },
    );
  };

  const proceedAfterRecipeFailure = (): void => {
    const id = recipeFailure?.id ?? '';
    reset();
    props.onClose();
    if (id !== '') {
      props.onCreated(id);
    }
  };

  return (
    <PageCreateDrawer
      blocksMode={props.schemaVersion === 2}
      busy={busy}
      callbacks={{
        onKind: (kind) => {
          setDraft((current) => ({ ...current, kind }));
          setFailureField(null);
        },
        onTitleChange: (title) => {
          setDraft((current) => ({
            ...current,
            title,
            // 地址由标题自动推导（I-02 的 slug 化）；用户手动改过后不再覆盖。
            address: current.addressTouched ? current.address : slugifyTitle(title),
          }));
        },
        onAddressChange: (address) => {
          setDraft((current) => ({ ...current, address, addressTouched: true }));
        },
        onParentChange: (parentId) => {
          setDraft((current) => ({ ...current, parentId }));
        },
        onOrderChange: (orderText) => {
          setDraft((current) => ({ ...current, orderText }));
        },
        onNavigationChange: (inNavigation) => {
          setDraft((current) => ({ ...current, inNavigation }));
        },
        onNext: () => {
          setStep((current) => Math.min(current + 1, 2));
        },
        onBack: () => {
          if (busy || submittingRef.current) return;
          setStep((current) => Math.max(current - 1, 0));
        },
        onCancel: () => {
          if (busy || submittingRef.current) return;
          reset();
          props.onClose();
        },
        onSubmit: submit,
      }}
      detailPresetExists={detailPresetExists}
      draft={draft}
      errors={errors}
      failureField={failureField}
      recipeFailure={recipeFailure}
      onProceedAfterRecipeFailure={proceedAfterRecipeFailure}
      open={props.open}
      parentAddress={parentAddress}
      parentOptions={[
        { id: 'root', label: messages.pageCreate.parentRoot },
        ...props.pages
          .filter((page) => page.kind !== 'home' && page.kind !== 'detail-preset')
          .map((page) => ({
            id: page.id,
            label: `${'　'.repeat(depthOf(props.pages, page.id))}${page.title}`,
          })),
      ]}
      sourceLocale={props.sourceLocale}
      step={step}
    />
  );
}
