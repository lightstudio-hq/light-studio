import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  LinkIcon,
  PlusIcon,
  ShieldCheckIcon,
  Tooltip,
  TrashIcon,
  useFluidTabIndicator,
  useScrollEdgeFade,
} from '@psb/ui-kit';
import { MAX_FOOTER_LINK_LABEL_LENGTH, MAX_SITE_FOOTER_LINKS } from '@psb/core-schema';

import { pickText, type Locale } from '../app/messages.js';
import type { FooterLinksValidation } from './site-footer-links-model.js';
import { localeDisplayName } from './site-locales-model.js';
import type { FooterLinkItemView } from '../data/types.js';

const MPS_URL_PREFIX = 'https://beian.mps.gov.cn/';

/** 判断网址是否为「公安备案查询模板缺少纯数字编号」而非协议格式错误（D-15）。 */
function isMissingMpsFilingCode(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed.toLowerCase().startsWith(MPS_URL_PREFIX)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase() !== 'beian.mps.gov.cn') {
      return false;
    }
    const match = /(?:^|[?#&])code=([^&#]*)/iu.exec(`${parsed.search}${parsed.hash}`);
    return match !== null && !/^\d+$/u.test(match[1] ?? '');
  } catch {
    return false;
  }
}

/** 判断页脚链接是否处于「刚插入模板/新行、待用户补全」的温和引导态（D-15）。 */
function isPendingFooterLinkRow(row: FooterLinkItemView): boolean {
  const trimmedUrl = row.url.trim();
  if (isMissingMpsFilingCode(trimmedUrl)) {
    return true;
  }
  const hasAnyLabel = Object.values(row.label).some(
    (val) => typeof val === 'string' && val.trim().length > 0,
  );
  return !hasAnyLabel && (trimmedUrl === '' || trimmedUrl === 'https://');
}

interface EditorCopy {
  readonly labelPlaceholder: string;
  readonly icpLabelPlaceholder: string;
  readonly mpsLabelPlaceholder: string;
  readonly urlPlaceholder: string;
  readonly badgeToggle: string;
  readonly moveUp: string;
  readonly moveDown: string;
  readonly remove: string;
  readonly addLink: string;
  readonly addIcpPreset: string;
  readonly addMpsPreset: string;
  readonly hintPendingMps: string;
  readonly hintPendingLink: string;
  readonly errLabelRequired: string;
  readonly errLabelTooLong: string;
  readonly errMpsCodeRequired: string;
  readonly errUrlInvalid: string;
  readonly errTooMany: string;
}

const COPY: Readonly<Record<Locale, EditorCopy>> = {
  'zh-CN': {
    labelPlaceholder: '输入显示文字（如隐私政策、联系方式）',
    icpLabelPlaceholder: '输入真实 ICP 备案号',
    mpsLabelPlaceholder: '输入真实公安备案号',
    urlPlaceholder: 'https://...',
    badgeToggle: '警徽',
    moveUp: '上移',
    moveDown: '下移',
    remove: '删除',
    addLink: '添加链接',
    addIcpPreset: 'ICP 备案模板',
    addMpsPreset: '公安备案模板',
    hintPendingMps: '待补全编号：请填写你的真实公安备案号，并在链接末尾 code= 后填入纯数字编号',
    hintPendingLink: '待补全内容：请填写显示文字与完整网址',
    errLabelRequired: '请至少填写一种语言的显示文字',
    errLabelTooLong: `显示文字不得超过 ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 个字符`,
    errMpsCodeRequired: '请在公安备案链接末尾 code= 后填入纯数字备案编号',
    errUrlInvalid: '仅支持 https://、http://、mailto: 或 tel: 链接',
    errTooMany: `最多支持 ${String(MAX_SITE_FOOTER_LINKS)} 条页脚链接`,
  },
  'zh-TW': {
    labelPlaceholder: '輸入顯示文字（如隱私權政策、聯絡方式）',
    icpLabelPlaceholder: '輸入真實 ICP 備案編號',
    mpsLabelPlaceholder: '輸入真實公安備案編號',
    urlPlaceholder: 'https://...',
    badgeToggle: '警徽',
    moveUp: '上移',
    moveDown: '下移',
    remove: '刪除',
    addLink: '新增連結',
    addIcpPreset: 'ICP 備案範本',
    addMpsPreset: '公安備案範本',
    hintPendingMps: '待補全編號：請填寫真實公安備案編號，並在連結末尾 code= 後填入純數字編號',
    hintPendingLink: '待補全內容：請填寫顯示文字與完整網址',
    errLabelRequired: '請至少填寫一種語言的顯示文字',
    errLabelTooLong: `顯示文字不可超過 ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 個字元`,
    errMpsCodeRequired: '請在公安備案連結末尾 code= 後填入純數字備案編號',
    errUrlInvalid: '僅支援 https://、http://、mailto: 或 tel: 連結',
    errTooMany: `最多支援 ${String(MAX_SITE_FOOTER_LINKS)} 條頁尾連結`,
  },
  en: {
    labelPlaceholder: 'Enter display text (e.g. Privacy Policy)',
    icpLabelPlaceholder: 'Enter your ICP filing number',
    mpsLabelPlaceholder: 'Enter your MPS filing number',
    urlPlaceholder: 'https://...',
    badgeToggle: 'Badge',
    moveUp: 'Move up',
    moveDown: 'Move down',
    remove: 'Remove',
    addLink: 'Add link',
    addIcpPreset: 'ICP preset',
    addMpsPreset: 'MPS badge preset',
    hintPendingMps:
      'Enter your real MPS filing number and append its numeric code after code= in the URL',
    hintPendingLink: 'Enter display text and a destination URL to complete this link',
    errLabelRequired: 'Enter display text for at least one language',
    errLabelTooLong: `Display text must be ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} characters or fewer`,
    errMpsCodeRequired: 'Append your numeric MPS filing code after code= in the link URL',
    errUrlInvalid: 'Use a valid https://, http://, mailto:, or tel: URL',
    errTooMany: `At most ${String(MAX_SITE_FOOTER_LINKS)} footer links are supported`,
  },
  ja: {
    labelPlaceholder: '表示テキストを入力（例：プライバシーポリシー）',
    icpLabelPlaceholder: '実際の ICP 届出番号を入力',
    mpsLabelPlaceholder: '実際の公安届出番号を入力',
    urlPlaceholder: 'https://...',
    badgeToggle: 'バッジ',
    moveUp: '上へ移動',
    moveDown: '下へ移動',
    remove: '削除',
    addLink: 'リンクを追加',
    addIcpPreset: 'ICP テンプレート',
    addMpsPreset: '公安届出テンプレート',
    hintPendingMps:
      '実際の公安届出番号を入力し、URL 末尾の code= の後に半角数字の番号を追記してください',
    hintPendingLink: '表示テキストとリンク先 URL を入力してください',
    errLabelRequired: 'いずれかの言語で表示テキストを入力してください',
    errLabelTooLong: `表示テキストは ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 文字以内で入力してください`,
    errMpsCodeRequired: '公安届出リンク末尾の code= の後に半角数字の届出番号を入力してください',
    errUrlInvalid: 'https://、http://、mailto:、tel: のみ使用できます',
    errTooMany: `フッターリンクは最大 ${String(MAX_SITE_FOOTER_LINKS)} 件までです`,
  },
};

export interface SiteFooterLinksEditorProps {
  readonly items: readonly FooterLinkItemView[];
  readonly locales: readonly string[];
  readonly sourceLocale: string;
  readonly activeLocale: string;
  readonly uiLocale: Locale;
  readonly disabled: boolean;
  readonly validation: FooterLinksValidation;
  readonly submitAttempted?: boolean;
  readonly onActiveLocaleChange: (locale: string) => void;
  readonly onChange: (next: readonly FooterLinkItemView[]) => void;
}

export function SiteFooterLinksEditor(props: SiteFooterLinksEditorProps): ReactElement {
  const copy = pickText(COPY, props.uiLocale);
  const canAdd = !props.disabled && props.items.length < MAX_SITE_FOOTER_LINKS;
  const nextKeySeqRef = useRef(1);
  const [rowKeys, setRowKeys] = useState<string[]>(() =>
    props.items.map((_, idx) => `fl-${String(idx)}`),
  );
  const [touchedRowKeys, setTouchedRowKeys] = useState<Readonly<Record<string, true>>>({});
  const [pendingFocus, setPendingFocus] = useState<{
    readonly index: number;
    readonly field: 'label' | 'url';
  } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const localeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: props.activeLocale,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${props.uiLocale}:${props.locales.join(',')}`,
    disabled: props.locales.length <= 1 || props.items.length === 0,
  });
  const localeFade = useScrollEdgeFade<HTMLDivElement>({
    axis: 'x',
    ref: localeFluid.containerRef,
    layoutKey: `${props.uiLocale}:${props.locales.join(',')}`,
    disabled: props.locales.length <= 1 || props.items.length === 0,
  });

  useEffect(() => {
    if (pendingFocus === null || typeof window === 'undefined') {
      return undefined;
    }
    const rafId = window.requestAnimationFrame(() => {
      const selector =
        pendingFocus.field === 'url'
          ? `[data-psb="settings-footer-link-url-${String(pendingFocus.index)}"]`
          : `[data-psb="settings-footer-link-label-${String(pendingFocus.index)}"]`;
      const input = listRef.current?.querySelector<HTMLInputElement>(selector);
      if (input !== null && input !== undefined) {
        input.focus();
        if (pendingFocus.field === 'url') {
          const end = input.value.length;
          try {
            input.setSelectionRange(end, end);
          } catch {
            // type="url" 在部分内核上不支持 setSelectionRange，忽略即可
          }
        }
      }
      setPendingFocus(null);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [pendingFocus]);

  const activeRowKeys = Array.from(
    { length: props.items.length },
    (_, idx) => rowKeys[idx] ?? `fl-init-${String(idx)}`,
  );

  const markRowTouched = (rowKey: string): void => {
    setTouchedRowKeys((prev) => (prev[rowKey] ? prev : { ...prev, [rowKey]: true }));
  };

  const updateRow = (
    index: number,
    updater: (row: FooterLinkItemView) => FooterLinkItemView,
  ): void => {
    const next = props.items.map((item, idx) => (idx === index ? updater(item) : item));
    props.onChange(next);
  };

  const moveRow = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= props.items.length) {
      return;
    }
    const nextKeys = [...activeRowKeys];
    const [movedKey] = nextKeys.splice(index, 1);
    if (movedKey !== undefined) {
      nextKeys.splice(target, 0, movedKey);
      setRowKeys(nextKeys);
    }
    const next = [...props.items];
    const [moved] = next.splice(index, 1);
    if (moved !== undefined) {
      next.splice(target, 0, moved);
      props.onChange(next);
    }
  };

  const removeRow = (index: number): void => {
    setRowKeys(activeRowKeys.filter((_, idx) => idx !== index));
    props.onChange(props.items.filter((_, idx) => idx !== index));
  };

  const appendRow = (row: FooterLinkItemView, focusField?: 'label' | 'url'): void => {
    if (!canAdd) {
      return;
    }
    const nextIndex = props.items.length;
    setRowKeys([...activeRowKeys, `fl-add-${String(nextKeySeqRef.current++)}`]);
    props.onChange([...props.items, row]);
    if (focusField !== undefined) {
      setPendingFocus({ index: nextIndex, field: focusField });
    }
  };

  return (
    <div className="psb-footer-links-editor" data-psb="settings-footer-links-editor">
      {props.locales.length > 1 && props.items.length > 0 ? (
        <div className="psb-locale-bar">
          <div
            {...localeFluid.railProps}
            className={`psb-locale-pills ${localeFade.className}`}
            role="tablist"
          >
            {localeFluid.indicator}
            {props.locales.map((loc) => (
              <button
                aria-selected={props.activeLocale === loc}
                className={`psb-locale-pill${props.activeLocale === loc ? ' is-active' : ''}`}
                data-psb={`settings-footer-links-locale-${loc}`}
                key={loc}
                onClick={() => props.onActiveLocaleChange(loc)}
                role="tab"
                type="button"
              >
                <span>{localeDisplayName(loc)}</span>
              </button>
            ))}
          </div>
          <span className="psb-locale-progress num">
            {`${String(props.items.length)}/${String(MAX_SITE_FOOTER_LINKS)}`}
          </span>
        </div>
      ) : null}

      {props.items.length > 0 ? (
        <div className="psb-footer-links-list" data-psb="settings-footer-links-list" ref={listRef}>
          {props.items.map((item, index) => {
            const rowKey = activeRowKeys[index] ?? `fl-fallback-${String(index)}`;
            const rowErr = props.validation.rowErrors[index];
            const labelValue = item.label[props.activeLocale] ?? '';
            const fallbackLabel =
              props.activeLocale !== props.sourceLocale
                ? (item.label[props.sourceLocale] ?? '').trim()
                : '';
            const hasBadge = item.icon === 'police-badge';
            const missingMpsCode = isMissingMpsFilingCode(item.url);
            const rowPending = isPendingFooterLinkRow(item);
            const showErrors =
              props.submitAttempted === true || touchedRowKeys[rowKey] === true || !rowPending;
            const showLabelError =
              showErrors && (rowErr?.labelMissing === true || rowErr?.labelTooLong === true);
            const showUrlError = showErrors && rowErr?.urlInvalid === true;

            const rowPlaceholder =
              fallbackLabel !== ''
                ? fallbackLabel
                : item.url.trim().toLowerCase().startsWith(MPS_URL_PREFIX)
                  ? copy.mpsLabelPlaceholder
                  : item.url.trim().toLowerCase().startsWith('https://beian.miit.gov.cn/')
                    ? copy.icpLabelPlaceholder
                    : copy.labelPlaceholder;

            return (
              <div
                className="psb-footer-link-row"
                data-pending={!showErrors && rowPending ? 'true' : undefined}
                data-psb={`settings-footer-link-row-${String(index)}`}
                key={rowKey}
              >
                <div className="psb-footer-link-fields">
                  <input
                    aria-invalid={showLabelError}
                    className="field-input"
                    data-psb={`settings-footer-link-label-${String(index)}`}
                    disabled={props.disabled}
                    onBlur={() => markRowTouched(rowKey)}
                    onChange={(event) => {
                      const val = event.target.value;
                      updateRow(index, (row) => ({
                        ...row,
                        label: {
                          ...row.label,
                          [props.activeLocale]: val,
                        },
                      }));
                    }}
                    placeholder={rowPlaceholder}
                    title={labelValue !== '' ? labelValue : undefined}
                    type="text"
                    value={labelValue}
                  />
                  <input
                    aria-invalid={showUrlError}
                    className="field-input"
                    data-psb={`settings-footer-link-url-${String(index)}`}
                    disabled={props.disabled}
                    onBlur={() => markRowTouched(rowKey)}
                    onChange={(event) => {
                      const val = event.target.value;
                      updateRow(index, (row) => ({ ...row, url: val }));
                    }}
                    placeholder={copy.urlPlaceholder}
                    title={item.url !== '' ? item.url : undefined}
                    type="url"
                    value={item.url}
                  />
                </div>
                <div className="psb-footer-link-actions">
                  <button
                    aria-pressed={hasBadge}
                    className="psb-icon-action-btn"
                    data-psb={`settings-footer-link-badge-${String(index)}`}
                    disabled={props.disabled}
                    onClick={() =>
                      updateRow(index, (row) => {
                        if (row.icon === 'police-badge') {
                          const { icon: _removed, ...rest } = row;
                          return rest;
                        }
                        return { ...row, icon: 'police-badge' };
                      })
                    }
                    type="button"
                  >
                    <ShieldCheckIcon size={14} />
                    <span>{copy.badgeToggle}</span>
                  </button>
                  <Tooltip content={copy.moveUp}>
                    <button
                      aria-label={copy.moveUp}
                      className="psb-icon-action-btn"
                      data-psb={`settings-footer-link-up-${String(index)}`}
                      disabled={props.disabled || index === 0}
                      onClick={() => moveRow(index, -1)}
                      type="button"
                    >
                      <ArrowUpIcon size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip content={copy.moveDown}>
                    <button
                      aria-label={copy.moveDown}
                      className="psb-icon-action-btn"
                      data-psb={`settings-footer-link-down-${String(index)}`}
                      disabled={props.disabled || index === props.items.length - 1}
                      onClick={() => moveRow(index, 1)}
                      type="button"
                    >
                      <ArrowDownIcon size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip content={copy.remove}>
                    <button
                      aria-label={copy.remove}
                      className="psb-icon-action-btn is-danger"
                      data-psb={`settings-footer-link-remove-${String(index)}`}
                      disabled={props.disabled}
                      onClick={() => removeRow(index)}
                      type="button"
                    >
                      <TrashIcon size={14} />
                    </button>
                  </Tooltip>
                </div>
                {!showErrors && rowPending ? (
                  <p
                    className="psb-field-pending-hint"
                    data-psb={`settings-footer-link-pending-${String(index)}`}
                    role="status"
                  >
                    {missingMpsCode ? copy.hintPendingMps : copy.hintPendingLink}
                  </p>
                ) : null}
                {showErrors && rowErr?.labelMissing === true ? (
                  <p className="psb-field-error" role="alert">
                    {copy.errLabelRequired}
                  </p>
                ) : showErrors && rowErr?.labelTooLong === true ? (
                  <p className="psb-field-error" role="alert">
                    {copy.errLabelTooLong}
                  </p>
                ) : null}
                {showUrlError ? (
                  <p className="psb-field-error" role="alert">
                    {missingMpsCode ? copy.errMpsCodeRequired : copy.errUrlInvalid}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {props.validation.tooMany ? (
        <p className="psb-field-error" role="alert">
          {copy.errTooMany}
        </p>
      ) : null}

      <div className="psb-footer-links-toolbar">
        <button
          className="psb-icon-action-btn psb-footer-preset-btn"
          data-psb="settings-footer-link-add"
          disabled={!canAdd}
          onClick={() =>
            appendRow(
              {
                label: { [props.activeLocale]: '' },
                url: 'https://',
              },
              'label',
            )
          }
          type="button"
        >
          <PlusIcon size={14} />
          <span>{copy.addLink}</span>
        </button>
        <button
          className="psb-icon-action-btn psb-footer-preset-btn"
          data-psb="settings-footer-link-preset-icp"
          disabled={!canAdd}
          onClick={() =>
            appendRow(
              {
                label: { [props.activeLocale]: '' },
                url: 'https://beian.miit.gov.cn/',
              },
              'label',
            )
          }
          type="button"
        >
          <LinkIcon size={14} />
          <span>{copy.addIcpPreset}</span>
        </button>
        <button
          className="psb-icon-action-btn psb-footer-preset-btn"
          data-psb="settings-footer-link-preset-mps"
          disabled={!canAdd}
          onClick={() =>
            appendRow(
              {
                label: { [props.activeLocale]: '' },
                url: 'https://beian.mps.gov.cn/#/query/webSearch?code=',
                icon: 'police-badge',
              },
              'label',
            )
          }
          type="button"
        >
          <ShieldCheckIcon size={14} />
          <span>{copy.addMpsPreset}</span>
        </button>
      </div>
    </div>
  );
}
