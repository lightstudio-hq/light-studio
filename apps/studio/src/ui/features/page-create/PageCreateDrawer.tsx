/**
 * 新建页面向导（Wave 12 S2，ADR-0056 / D-195）：`PageCreatePanel` 是三步
 * （类型 → 标题与地址 → 位置与导航）的**纯展示内容**——step / draft / errors /
 * busy 全由容器传入，不套 Portal（SSR 单测直接渲染它，断言不进传送门的内容）；
 * `PageCreateDrawer` 用 ui-kit 的 `SideDialog` 承载浮层行为（焦点陷阱、Esc /
 * 点背景关闭、焦点归还、aria 都归 Base UI，S2-R1 起替换掉 S2 的自绘标记——
 * 那版没有模态行为且 Esc 不关闭）。
 *
 * 类型卡面只写用途与「建议包含哪些板块」：创建契约落 `modules: []`，板块由用户
 * 在搭建器里手动添加（任务书 §2.3 勘误口径），卡面不承诺自动生成。首页恒置灰
 * （项目初始化时生成）；已有详情预设时该卡置灰（I-09）。地址只写源语言，其余
 * 语言默认「未发布此页」。加入导航默认不勾（M05-R02）。
 */
import type { ChangeEvent, ReactElement } from 'react';
import { AddressInput, FieldGroup, SideDialog, Steps } from '@psb/ui-kit';

import { interpolate, messages, useUiLanguage } from '../../app/messages.js';
import { PAGE_CREATE_RECIPES } from './page-create-model.js';
import type { CreateFailureTarget, CreatePageKind, PageCreateDraft } from './page-create-model.js';
import type { AddressIssue } from './page-create-model.js';

/** 本地校验的即时结果（容器算好传入；null = 无错，'empty' = 还没填）。 */
export type AddressErrorView = AddressIssue | 'empty' | null;

export interface PageCreatePanelProps {
  readonly blocksMode?: boolean;
  readonly step: number;
  readonly draft: PageCreateDraft;
  readonly errors: Readonly<{
    readonly title: boolean;
    readonly address: AddressErrorView;
    readonly order: boolean;
    readonly prefix: boolean;
  }>;
  readonly busy: boolean;
  /** 服务端失败的提示位（detailPreset 时容器已把 step 拨回类型步）。 */
  readonly failureField: CreateFailureTarget | null;
  /** 配方套用失败（S10 追拍：页面已创建，等用户点「继续」收尾）；null/undefined = 正常流。 */
  readonly recipeFailure?: Readonly<{ readonly id: string }> | null;
  readonly onProceedAfterRecipeFailure?: () => void;
  readonly detailPresetExists: boolean;
  /** 父页候选（含根，按层级缩进的深度由容器算好）。 */
  readonly parentOptions: readonly Readonly<{ id: string; label: string }>[];
  /** 所选父页在源语言的地址（I-07 提示用；undefined = 根或父页无地址）。 */
  readonly parentAddress: string | undefined;
  readonly sourceLocale: string;
  readonly callbacks: Readonly<{
    onKind: (kind: CreatePageKind) => void;
    onTitleChange: (title: string) => void;
    onAddressChange: (address: string) => void;
    onParentChange: (parentId: string | null) => void;
    onOrderChange: (text: string) => void;
    onNavigationChange: (inNavigation: boolean) => void;
    onNext: () => void;
    onBack: () => void;
    onCancel: () => void;
    onSubmit: () => void;
  }>;
}

export interface PageCreateDrawerProps extends PageCreatePanelProps {
  readonly open: boolean;
}

const KIND_ORDER: readonly CreatePageKind[] = ['about', 'gallery', 'detail-preset', 'custom'];

/** 地址问题 → 文案（空 / 格式共用一条，保留字与占用各一条）。 */
function addressErrorTextOf(
  issue: AddressErrorView,
  text: typeof messages.pageCreate,
): string | undefined {
  if (issue === null) {
    return undefined;
  }
  if (issue === 'reserved') {
    return text.addressReserved;
  }
  if (issue === 'taken') {
    return text.addressTaken;
  }
  return text.addressInvalid;
}

/** 浮层壳：右贴边模态抽屉 + 关闭（Esc / 背景 / 按钮）；内容全在 Panel。 */
export function PageCreateDrawer(props: PageCreateDrawerProps): ReactElement | null {
  useUiLanguage();
  const { open, callbacks, ...panel } = props;
  return (
    <SideDialog
      closeDataPsb="page-create-close"
      closeLabel={messages.pageCreate.cancel}
      dataPsb="page-create-drawer"
      onClose={callbacks.onCancel}
      open={open}
      title={messages.pageCreate.heading}
    >
      <PageCreatePanel {...panel} callbacks={callbacks} />
    </SideDialog>
  );
}

export function PageCreatePanel(props: PageCreatePanelProps): ReactElement {
  useUiLanguage();
  const text = messages.pageCreate;
  const addressErrorText = addressErrorTextOf(props.errors.address, text);
  const recipePending = props.recipeFailure !== undefined && props.recipeFailure !== null;
  const nextDisabled =
    recipePending ||
    (props.step === 0
      ? props.draft.kind === null
      : props.errors.title || props.errors.address !== null);
  const submitDisabled =
    props.busy ||
    recipePending ||
    props.errors.title ||
    props.errors.address !== null ||
    props.errors.order ||
    props.errors.prefix;

  return (
    <div className="psb-page-create" data-psb="page-create">
      <Steps
        current={props.step}
        items={[{ label: text.stepKinds }, { label: text.stepAddress }, { label: text.stepPlace }]}
      />
      {props.step === 0 ? (
        <fieldset className="psb-page-create-kinds">
          <legend>{text.kindsHeading}</legend>
          <div className="psb-page-create-kind-grid">
            {/* 首页不可新建（ADR-0056 §2.2-1）：恒置灰并说明原因。 */}
            <div
              aria-disabled="true"
              className="psb-page-create-card is-disabled"
              data-kind="home"
              data-psb="page-create-kind"
            >
              <strong>{messages.pages.kindLabels.home}</strong>
              <span>{text.homeDisabled}</span>
            </div>
            {KIND_ORDER.map((kind) => {
              const card = text.cards[kind];
              const disabled = kind === 'detail-preset' && props.detailPresetExists;
              return (
                <button
                  aria-pressed={props.draft.kind === kind}
                  className={
                    props.draft.kind === kind
                      ? 'psb-page-create-card is-selected'
                      : 'psb-page-create-card'
                  }
                  data-kind={kind}
                  data-psb="page-create-kind"
                  disabled={disabled}
                  key={kind}
                  onClick={() => {
                    props.callbacks.onKind(kind);
                  }}
                  type="button"
                >
                  <strong>{card.title}</strong>
                  <span>{card.description}</span>
                  {/* 配方预览（S10，任务书 §2.9）：内置只读表的模块序列 chips——
                  只表达「会插入哪些空模块」的形状，不写任何会印在站上的字。 */}
                  {props.blocksMode === true ? null : PAGE_CREATE_RECIPES[kind].length === 0 ? (
                    <span className="psb-editor-muted">{text.recipeEmpty}</span>
                  ) : (
                    <span className="psb-page-create-recipe" data-psb="page-create-recipe">
                      {PAGE_CREATE_RECIPES[kind].map((moduleKind, chipIndex) => (
                        <span
                          className="psb-page-create-recipe-chip"
                          key={`${moduleKind}:${String(chipIndex)}`}
                        >
                          {messages.pages.modulesSection.typeLabels[moduleKind]}
                        </span>
                      ))}
                    </span>
                  )}
                  {props.blocksMode === true ? null : (
                    <span className="psb-editor-muted">{card.modules}</span>
                  )}
                  {disabled ? (
                    <span className="psb-form-error">{text.detailPresetExists}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
          <p className="psb-editor-muted">{text.modulesHint}</p>
          {props.failureField === 'detailPreset' ? (
            <p className="psb-form-error" role="alert">
              {text.detailPresetExists}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {props.step === 1 ? (
        <div className="psb-page-create-address">
          <FieldGroup
            {...(props.errors.title ? { error: text.titleInvalid } : {})}
            hint={text.titleHint}
            htmlFor="page-create-title"
            label={text.titleLabel}
          >
            <input
              className="psb-input"
              id="page-create-title"
              value={props.draft.title}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                props.callbacks.onTitleChange(event.currentTarget.value);
              }}
            />
          </FieldGroup>
          {/* AddressInput 不收 id（Base UI 自己生成），label 用包裹式关联。 */}
          <div className="psb-builder-field">
            <label className="psb-page-create-address-label">
              {`${text.addressLabel}（${props.sourceLocale}）`}
              <AddressInput
                invalid={props.errors.address !== null}
                onChange={props.callbacks.onAddressChange}
                value={props.draft.address}
              />
            </label>
            <p className="psb-editor-muted">{text.addressHint}</p>
            {addressErrorText === undefined ? null : (
              <p className="psb-form-error" role="alert">
                {addressErrorText}
              </p>
            )}
          </div>
          {props.failureField === 'address' ? (
            <p className="psb-form-error" role="alert">
              {text.addressTaken}
            </p>
          ) : null}
        </div>
      ) : null}
      {props.step === 2 ? (
        <div className="psb-page-create-place">
          <FieldGroup htmlFor="page-create-parent" label={text.parentLabel}>
            <select
              className="psb-input"
              id="page-create-parent"
              value={props.draft.parentId ?? ''}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                props.callbacks.onParentChange(
                  event.currentTarget.value === '' ? null : event.currentTarget.value,
                );
              }}
            >
              {props.parentOptions.map((option) => (
                <option key={option.id} value={option.id === 'root' ? '' : option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            {props.failureField === 'parentId' ? (
              <p className="psb-form-error" role="alert">
                {text.parentInvalid}
              </p>
            ) : null}
          </FieldGroup>
          <FieldGroup
            {...(props.errors.order ? { error: text.orderInvalid } : {})}
            hint={text.orderHint}
            htmlFor="page-create-order"
            label={text.orderLabel}
          >
            <input
              className="psb-input"
              id="page-create-order"
              inputMode="numeric"
              value={props.draft.orderText}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                props.callbacks.onOrderChange(event.currentTarget.value);
              }}
            />
          </FieldGroup>
          {props.errors.prefix ? (
            <p className="psb-form-error" role="alert">
              {interpolate(text.addressPrefixInvalid, { prefix: props.parentAddress ?? '' })}
            </p>
          ) : null}
          <label className="psb-builder-check">
            <input
              checked={props.draft.inNavigation}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                props.callbacks.onNavigationChange(event.currentTarget.checked);
              }}
              type="checkbox"
            />
            {text.navigationLabel}
          </label>
          <p className="psb-editor-muted">{text.navigationHint}</p>
        </div>
      ) : null}
      {props.failureField === 'banner' ? (
        <p className="psb-form-error" role="alert">
          {text.createFailed}
        </p>
      ) : null}
      {props.failureField === 'title' ? (
        <p className="psb-form-error" role="alert">
          {text.titleInvalid}
        </p>
      ) : null}
      {props.failureField === 'order' ? (
        <p className="psb-form-error" role="alert">
          {text.orderInvalid}
        </p>
      ) : null}
      {props.recipeFailure === undefined || props.recipeFailure === null ? null : (
        <div className="psb-form-error" data-testid="page-create-recipe-failed" role="alert">
          <p>{text.recipeFailed}</p>
          <button
            className="psb-button psb-button--primary"
            data-psb="page-create-recipe-proceed"
            onClick={() => {
              props.onProceedAfterRecipeFailure?.();
            }}
            type="button"
          >
            {text.recipeFailedProceed}
          </button>
        </div>
      )}
      <div className="psb-page-create-actions">
        {props.step > 0 ? (
          <button
            className="psb-button psb-button--ghost"
            onClick={props.callbacks.onBack}
            type="button"
          >
            {text.back}
          </button>
        ) : null}
        <button
          className="psb-button psb-button--ghost"
          onClick={props.callbacks.onCancel}
          type="button"
        >
          {text.cancel}
        </button>
        {props.step < 2 ? (
          <button
            className="psb-button psb-button--secondary"
            data-psb="page-create-next"
            disabled={nextDisabled}
            onClick={props.callbacks.onNext}
            type="button"
          >
            {text.next}
          </button>
        ) : (
          <button
            className="psb-button psb-button--primary"
            data-psb="page-create-submit"
            disabled={submitDisabled}
            onClick={props.callbacks.onSubmit}
            type="button"
          >
            {props.busy ? text.submitting : text.submit}
          </button>
        )}
      </div>
    </div>
  );
}
