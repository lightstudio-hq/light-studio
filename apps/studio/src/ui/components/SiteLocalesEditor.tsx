/**
 * 站点语言与默认回退语言编辑器（SettingsPage 专用，零括号、四语完整覆盖、边框图标按钮）。
 */
import { useState } from 'react';
import type { ReactElement } from 'react';

import { pickText, useUiLanguage, type Locale } from '../app/messages.js';

export const SUPPORTED_SITE_LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en', 'ja'];

const LOCALE_NATIVE_NAMES: Readonly<Record<string, string>> = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  en: 'English',
  ja: '日本語',
};

interface SiteLocalesEditorCopy {
  readonly listLabel: string;
  readonly sourceBadge: string;
  readonly setSourceBtn: string;
  readonly removeBtn: string;
  readonly addSelectLabel: string;
  readonly addBtn: string;
  readonly allAddedHint: string;
  readonly errEmpty: string;
  readonly errSourceMissing: string;
  readonly errRemoveSource: string;
}

const COPY: Readonly<Record<Locale, SiteLocalesEditorCopy>> = {
  'zh-CN': {
    listLabel: '已启用语言',
    sourceBadge: '默认语言',
    setSourceBtn: '设为默认',
    removeBtn: '移除',
    addSelectLabel: '选择要添加的语言',
    addBtn: '添加语言',
    allAddedHint: '已启用全部四种语言',
    errEmpty: '至少保留一种站点语言',
    errSourceMissing: '默认语言必须包含在已启用语言中',
    errRemoveSource: '请先切换默认语言再移除当前项',
  },
  'zh-TW': {
    listLabel: '已啟用語言',
    sourceBadge: '預設語言',
    setSourceBtn: '設為預設',
    removeBtn: '移除',
    addSelectLabel: '選擇要新增的語言',
    addBtn: '新增語言',
    allAddedHint: '已啟用全部四種語言',
    errEmpty: '至少保留一種網站語言',
    errSourceMissing: '預設語言必須包含在已啟用語言中',
    errRemoveSource: '請先切換預設語言再移除目前項目',
  },
  en: {
    listLabel: 'Enabled languages',
    sourceBadge: 'Default',
    setSourceBtn: 'Set default',
    removeBtn: 'Remove',
    addSelectLabel: 'Choose language to add',
    addBtn: 'Add',
    allAddedHint: 'All four languages are enabled',
    errEmpty: 'Keep at least one site language',
    errSourceMissing: 'Default language must be in enabled languages',
    errRemoveSource: 'Switch default language before removing this one',
  },
  ja: {
    listLabel: '有効な言語',
    sourceBadge: '既定言語',
    setSourceBtn: '既定に設定',
    removeBtn: '削除',
    addSelectLabel: '追加する言語を選択',
    addBtn: '追加',
    allAddedHint: '全4言語が有効です',
    errEmpty: '少なくとも1つの言語を残してください',
    errSourceMissing: '既定言語は有効な言語に含める必要があります',
    errRemoveSource: '削除する前に既定言語を切り替えてください',
  },
};

export interface SiteLocalesEditorProps {
  readonly locales: readonly string[];
  readonly sourceLocale: string;
  readonly disabled?: boolean;
  readonly onChange: (next: { readonly locales: string[]; readonly sourceLocale: string }) => void;
}

export function localeDisplayName(locale: string): string {
  return LOCALE_NATIVE_NAMES[locale] ?? locale;
}

export function SiteLocalesEditor(props: SiteLocalesEditorProps): ReactElement {
  const uiLang = useUiLanguage();
  const copy = pickText(COPY, uiLang);
  const disabled = props.disabled === true;
  const availableToAdd = SUPPORTED_SITE_LOCALES.filter((loc) => !props.locales.includes(loc));
  const [pickedLocale, setPickedLocale] = useState<string>('');
  const [errorText, setErrorText] = useState<string | null>(null);

  const selectedAdd =
    pickedLocale !== '' && availableToAdd.includes(pickedLocale as Locale)
      ? pickedLocale
      : (availableToAdd[0] ?? '');

  const handleSetSource = (locale: string): void => {
    if (disabled || !props.locales.includes(locale)) {
      return;
    }
    setErrorText(null);
    props.onChange({ locales: [...props.locales], sourceLocale: locale });
  };

  const handleRemove = (locale: string): void => {
    if (disabled) {
      return;
    }
    if (props.locales.length <= 1) {
      setErrorText(copy.errEmpty);
      return;
    }
    if (locale === props.sourceLocale) {
      setErrorText(copy.errRemoveSource);
      return;
    }
    const nextLocales = props.locales.filter((item) => item !== locale);
    if (!nextLocales.includes(props.sourceLocale)) {
      setErrorText(copy.errSourceMissing);
      return;
    }
    setErrorText(null);
    props.onChange({ locales: nextLocales, sourceLocale: props.sourceLocale });
  };

  const handleAdd = (): void => {
    if (disabled || selectedAdd === '' || props.locales.includes(selectedAdd)) {
      return;
    }
    setErrorText(null);
    props.onChange({
      locales: [...props.locales, selectedAdd],
      sourceLocale: props.locales.includes(props.sourceLocale) ? props.sourceLocale : selectedAdd,
    });
    setPickedLocale('');
  };

  return (
    <div className="psb-locales-editor" data-psb="site-locales-editor">
      <ul aria-label={copy.listLabel} className="psb-locales-list">
        {props.locales.map((locale) => {
          const isSource = locale === props.sourceLocale;
          const canRemove = !disabled && props.locales.length > 1 && !isSource;
          return (
            <li
              className={`psb-locales-item${isSource ? ' is-source' : ''}`}
              data-locale={locale}
              data-psb={`site-locale-row-${locale}`}
              key={locale}
            >
              <div className="psb-locales-meta">
                <span className="psb-locales-name">{localeDisplayName(locale)}</span>
                <span className="psb-locales-code num">{locale}</span>
              </div>
              <div className="psb-locales-actions">
                {isSource ? (
                  <span
                    className="st-badge"
                    data-psb={`site-locale-source-${locale}`}
                    data-tone="ok"
                  >
                    {copy.sourceBadge}
                  </span>
                ) : (
                  <button
                    className="psb-icon-action-btn"
                    data-psb={`site-locale-set-source-${locale}`}
                    disabled={disabled}
                    onClick={() => handleSetSource(locale)}
                    type="button"
                  >
                    <svg
                      aria-hidden="true"
                      fill="none"
                      height="12"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      viewBox="0 0 16 16"
                      width="12"
                    >
                      <path d="m8 2 1.8 3.6 4 .6-2.9 2.8.7 4L8 11.1 4.4 13l.7-4-2.9-2.8 4-.6L8 2Z" />
                    </svg>
                    <span>{copy.setSourceBtn}</span>
                  </button>
                )}
                <button
                  aria-label={`${copy.removeBtn} ${locale}`}
                  className="psb-icon-action-btn is-danger"
                  data-psb={`site-locale-remove-${locale}`}
                  disabled={!canRemove}
                  onClick={() => handleRemove(locale)}
                  title={isSource ? copy.errRemoveSource : copy.removeBtn}
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    fill="none"
                    height="12"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    viewBox="0 0 16 16"
                    width="12"
                  >
                    <line x1="3" x2="13" y1="8" y2="8" />
                  </svg>
                  <span>{copy.removeBtn}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {availableToAdd.length > 0 ? (
        <div className="psb-locales-add-row">
          <select
            aria-label={copy.addSelectLabel}
            className="field-select"
            data-psb="site-locale-add-select"
            disabled={disabled}
            onChange={(event) => setPickedLocale(event.target.value)}
            value={selectedAdd}
          >
            {availableToAdd.map((loc) => (
              <option key={loc} value={loc}>
                {`${localeDisplayName(loc)} · ${loc}`}
              </option>
            ))}
          </select>
          <button
            className="psb-icon-action-btn"
            data-psb="site-locale-add-btn"
            disabled={disabled || selectedAdd === ''}
            onClick={handleAdd}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="12"
              stroke="currentColor"
              strokeWidth="1.8"
              viewBox="0 0 16 16"
              width="12"
            >
              <line x1="8" x2="8" y1="3" y2="13" />
              <line x1="3" x2="13" y1="8" y2="8" />
            </svg>
            <span>{copy.addBtn}</span>
          </button>
        </div>
      ) : (
        <p className="st-hint" data-psb="site-locale-all-added">
          {copy.allAddedHint}
        </p>
      )}

      {errorText !== null ? (
        <div className="st-inline-err" data-psb="site-locale-error" role="alert">
          {errorText}
        </div>
      ) : null}
    </div>
  );
}
