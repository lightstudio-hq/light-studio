import { useRef, useState, type ReactElement } from 'react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  LinkIcon,
  PlusIcon,
  ShieldCheckIcon,
  TrashIcon,
  useFluidTabIndicator,
} from '@psb/ui-kit';
import { MAX_FOOTER_LINK_LABEL_LENGTH, MAX_SITE_FOOTER_LINKS } from '@psb/core-schema';

import { pickText, type Locale } from '../app/messages.js';
import type { FooterLinksValidation } from './site-footer-links-model.js';
import { localeDisplayName } from './site-locales-model.js';
import type { FooterLinkItemView } from '../data/types.js';

interface EditorCopy {
  readonly labelPlaceholder: string;
  readonly urlPlaceholder: string;
  readonly badgeToggle: string;
  readonly moveUp: string;
  readonly moveDown: string;
  readonly remove: string;
  readonly addLink: string;
  readonly addIcpPreset: string;
  readonly addMpsPreset: string;
  readonly icpDefaultLabel: string;
  readonly mpsDefaultLabel: string;
  readonly errLabelRequired: string;
  readonly errLabelTooLong: string;
  readonly errUrlInvalid: string;
  readonly errTooMany: string;
}

const COPY: Readonly<Record<Locale, EditorCopy>> = {
  'zh-CN': {
    labelPlaceholder: '显示文字（如：京ICP备XXXXXXXX号 / 隐私政策）',
    urlPlaceholder: 'https://beian.miit.gov.cn/',
    badgeToggle: '警徽',
    moveUp: '上移',
    moveDown: '下移',
    remove: '删除',
    addLink: '添加链接',
    addIcpPreset: 'ICP 备案模板',
    addMpsPreset: '公安备案模板',
    icpDefaultLabel: '京ICP备XXXXXXXX号',
    mpsDefaultLabel: '京公网安备 XXXXXXXXXXXXXX号',
    errLabelRequired: '请至少填写一种语言的显示文字',
    errLabelTooLong: `显示文字不得超过 ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 个字符`,
    errUrlInvalid: '仅支持 https://、http://、mailto: 或 tel: 链接',
    errTooMany: `最多支持 ${String(MAX_SITE_FOOTER_LINKS)} 条页脚链接`,
  },
  'zh-TW': {
    labelPlaceholder: '顯示文字（如：隱私權政策 / GitHub）',
    urlPlaceholder: 'https://example.com',
    badgeToggle: '警徽',
    moveUp: '上移',
    moveDown: '下移',
    remove: '刪除',
    addLink: '新增連結',
    addIcpPreset: 'ICP 備案範本',
    addMpsPreset: '公安備案範本',
    icpDefaultLabel: '京ICP備XXXXXXXX號',
    mpsDefaultLabel: '京公網安備 XXXXXXXXXXXXXX號',
    errLabelRequired: '請至少填寫一種語言的顯示文字',
    errLabelTooLong: `顯示文字不可超過 ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 個字元`,
    errUrlInvalid: '僅支援 https://、http://、mailto: 或 tel: 連結',
    errTooMany: `最多支援 ${String(MAX_SITE_FOOTER_LINKS)} 條頁尾連結`,
  },
  en: {
    labelPlaceholder: 'Display text (e.g. Privacy Policy, GitHub, ICP Filing)',
    urlPlaceholder: 'https://example.com',
    badgeToggle: 'Badge',
    moveUp: 'Move up',
    moveDown: 'Move down',
    remove: 'Remove',
    addLink: 'Add link',
    addIcpPreset: 'ICP preset',
    addMpsPreset: 'MPS badge preset',
    icpDefaultLabel: 'ICP Filing No.',
    mpsDefaultLabel: 'Public Security Filing No.',
    errLabelRequired: 'Enter display text for at least one language',
    errLabelTooLong: `Display text must be ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} characters or fewer`,
    errUrlInvalid: 'Use a valid https://, http://, mailto:, or tel: URL',
    errTooMany: `At most ${String(MAX_SITE_FOOTER_LINKS)} footer links are supported`,
  },
  ja: {
    labelPlaceholder: '表示テキスト（例：プライバシーポリシー / GitHub）',
    urlPlaceholder: 'https://example.com',
    badgeToggle: 'バッジ',
    moveUp: '上へ移動',
    moveDown: '下へ移動',
    remove: '削除',
    addLink: 'リンクを追加',
    addIcpPreset: 'ICP テンプレート',
    addMpsPreset: '公安届出テンプレート',
    icpDefaultLabel: 'ICP 届出番号',
    mpsDefaultLabel: '公安届出番号',
    errLabelRequired: 'いずれかの言語で表示テキストを入力してください',
    errLabelTooLong: `表示テキストは ${String(MAX_FOOTER_LINK_LABEL_LENGTH)} 文字以内で入力してください`,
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
  readonly onActiveLocaleChange: (locale: string) => void;
  readonly onChange: (next: readonly FooterLinkItemView[]) => void;
}

export function SiteFooterLinksEditor(props: SiteFooterLinksEditorProps): ReactElement {
  const copy = pickText(COPY, props.uiLocale);
  const contentLocale: Locale =
    props.activeLocale === 'zh-TW' || props.activeLocale === 'en' || props.activeLocale === 'ja'
      ? props.activeLocale
      : 'zh-CN';
  const contentCopy = pickText(COPY, contentLocale);
  const canAdd = !props.disabled && props.items.length < MAX_SITE_FOOTER_LINKS;
  const nextKeySeqRef = useRef(1);
  const [rowKeys, setRowKeys] = useState<string[]>(() =>
    props.items.map((_, idx) => `fl-${String(idx)}`),
  );
  const localeFluid = useFluidTabIndicator<HTMLDivElement>({
    mode: 'ink-drop',
    activeKey: props.activeLocale,
    activeSelector: '[aria-selected="true"]',
    layoutKey: `${props.uiLocale}:${props.locales.join(',')}`,
    disabled: props.locales.length <= 1 || props.items.length === 0,
  });

  const activeRowKeys = Array.from(
    { length: props.items.length },
    (_, idx) => rowKeys[idx] ?? `fl-init-${String(idx)}`,
  );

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

  const appendRow = (row: FooterLinkItemView): void => {
    if (!canAdd) {
      return;
    }
    setRowKeys([...activeRowKeys, `fl-add-${String(nextKeySeqRef.current++)}`]);
    props.onChange([...props.items, row]);
  };

  return (
    <div className="psb-footer-links-editor" data-psb="settings-footer-links-editor">
      {props.locales.length > 1 && props.items.length > 0 ? (
        <div className="psb-locale-bar">
          <div {...localeFluid.railProps} className="psb-locale-pills" role="tablist">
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
        <div className="psb-footer-links-list" data-psb="settings-footer-links-list">
          {props.items.map((item, index) => {
            const rowErr = props.validation.rowErrors[index];
            const labelValue = item.label[props.activeLocale] ?? '';
            const fallbackLabel =
              props.activeLocale !== props.sourceLocale
                ? (item.label[props.sourceLocale] ?? '').trim()
                : '';
            const hasBadge = item.icon === 'police-badge';
            return (
              <div
                className="psb-footer-link-row"
                data-psb={`settings-footer-link-row-${String(index)}`}
                key={activeRowKeys[index] ?? `fl-fallback-${String(index)}`}
              >
                <div className="psb-footer-link-fields">
                  <input
                    aria-invalid={rowErr?.labelMissing === true || rowErr?.labelTooLong === true}
                    className="field-input"
                    data-psb={`settings-footer-link-label-${String(index)}`}
                    disabled={props.disabled}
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
                    placeholder={fallbackLabel !== '' ? fallbackLabel : copy.labelPlaceholder}
                    type="text"
                    value={labelValue}
                  />
                  <input
                    aria-invalid={rowErr?.urlInvalid === true}
                    className="field-input"
                    data-psb={`settings-footer-link-url-${String(index)}`}
                    disabled={props.disabled}
                    onChange={(event) => {
                      const val = event.target.value;
                      updateRow(index, (row) => ({ ...row, url: val }));
                    }}
                    placeholder={copy.urlPlaceholder}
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
                  <button
                    aria-label={copy.moveUp}
                    className="psb-icon-action-btn"
                    data-psb={`settings-footer-link-up-${String(index)}`}
                    disabled={props.disabled || index === 0}
                    onClick={() => moveRow(index, -1)}
                    title={copy.moveUp}
                    type="button"
                  >
                    <ArrowUpIcon size={14} />
                  </button>
                  <button
                    aria-label={copy.moveDown}
                    className="psb-icon-action-btn"
                    data-psb={`settings-footer-link-down-${String(index)}`}
                    disabled={props.disabled || index === props.items.length - 1}
                    onClick={() => moveRow(index, 1)}
                    title={copy.moveDown}
                    type="button"
                  >
                    <ArrowDownIcon size={14} />
                  </button>
                  <button
                    aria-label={copy.remove}
                    className="psb-icon-action-btn is-danger"
                    data-psb={`settings-footer-link-remove-${String(index)}`}
                    disabled={props.disabled}
                    onClick={() => removeRow(index)}
                    title={copy.remove}
                    type="button"
                  >
                    <TrashIcon size={14} />
                  </button>
                </div>
                {rowErr?.labelMissing === true ? (
                  <p className="psb-field-error" role="alert">
                    {copy.errLabelRequired}
                  </p>
                ) : rowErr?.labelTooLong === true ? (
                  <p className="psb-field-error" role="alert">
                    {copy.errLabelTooLong}
                  </p>
                ) : null}
                {rowErr?.urlInvalid === true ? (
                  <p className="psb-field-error" role="alert">
                    {copy.errUrlInvalid}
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
          className="psb-icon-action-btn"
          data-psb="settings-footer-link-add"
          disabled={!canAdd}
          onClick={() =>
            appendRow({
              label: { [props.activeLocale]: '' },
              url: 'https://',
            })
          }
          type="button"
        >
          <PlusIcon size={14} />
          <span>{copy.addLink}</span>
        </button>
        <button
          className="psb-icon-action-btn"
          data-psb="settings-footer-link-preset-icp"
          disabled={!canAdd}
          onClick={() =>
            appendRow({
              label: { [props.activeLocale]: contentCopy.icpDefaultLabel },
              url: 'https://beian.miit.gov.cn/',
            })
          }
          type="button"
        >
          <LinkIcon size={14} />
          <span>{copy.addIcpPreset}</span>
        </button>
        <button
          className="psb-icon-action-btn"
          data-psb="settings-footer-link-preset-mps"
          disabled={!canAdd}
          onClick={() =>
            appendRow({
              label: { [props.activeLocale]: contentCopy.mpsDefaultLabel },
              url: 'https://beian.mps.gov.cn/#/query/webSearch?code=',
              icon: 'police-badge',
            })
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
