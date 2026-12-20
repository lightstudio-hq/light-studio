/**
 * 六套官方起步搭配选择器（与桌面端 launcher.html 保持完全一致的结构与编号）。
 * 纯 CSS 微缩示意图渲染，零外链、零内联脚本，严守严格 CSP。
 */
import '../styles/onboarding.css';

import { useState } from 'react';
import type { ReactElement } from 'react';

import { messages, useUiLanguage } from './messages.js';
import { STARTER_TEMPLATE_IDS, type StarterTemplateId } from './onboarding-helpers.js';
import { getOnboardingCopy } from './onboarding-messages.js';

export interface StarterTemplatePickerProps {
  readonly value: StarterTemplateId;
  readonly onChange: (next: StarterTemplateId) => void;
  readonly disabled?: boolean;
  readonly groupId?: string;
}

function renderTemplateArt(id: StarterTemplateId): ReactElement {
  switch (id) {
    case 'swiss-editorial-portfolio':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--swiss">
          <div className="psb-art-sw-rule" />
          <div className="psb-art-sw-cols">
            <span className="psb-art-sw-frame" />
            <span className="psb-art-sw-col">
              <i />
              <i />
            </span>
          </div>
        </div>
      );
    case 'soft-minimal-gallery':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--minimal">
          <div className="psb-art-sm-hero" />
          <div className="psb-art-sm-pair">
            <span />
            <span />
          </div>
        </div>
      );
    case 'darkroom-narrative':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--darkroom">
          <div className="psb-art-dr-screen" />
          <div className="psb-art-dr-strip">
            <span />
            <span />
            <span />
          </div>
        </div>
      );
    case 'swiss-exhibition-chronicle':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--chronicle">
          <div className="psb-art-ch-fold">
            <span />
            <span />
          </div>
          <div className="psb-art-ch-spine" />
        </div>
      );
    case 'soft-minimal-monograph':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--monograph">
          <div className="psb-art-mo-stage" />
          <div className="psb-art-mo-spread">
            <span />
            <span />
          </div>
        </div>
      );
    case 'blank':
      return (
        <div aria-hidden="true" className="psb-starter-art psb-starter-art--blank">
          <div className="psb-art-blank-box">+</div>
        </div>
      );
  }
}

export function StarterTemplatePicker(props: StarterTemplatePickerProps): ReactElement {
  const lang = useUiLanguage();
  const text = messages.auth;
  const extraCopy = getOnboardingCopy(lang);
  const [detailOpen, setDetailOpen] = useState(false);
  const selectedOption = text.starterOptions[props.value];
  const selectedDetail = extraCopy.starterDetails[props.value];

  return (
    <div className="psb-starter-wrapper">
      <div
        aria-label={text.starterTemplateLabel}
        className="psb-starter-grid"
        data-psb={props.groupId ?? 'starter-template-picker'}
        role="group"
      >
        {STARTER_TEMPLATE_IDS.map((id) => {
          const option = text.starterOptions[id];
          const selected = props.value === id;
          return (
            <button
              aria-pressed={selected}
              className="psb-starter-card"
              data-psb={`starter-card-${id}`}
              data-template={id}
              disabled={props.disabled}
              key={id}
              onClick={() => {
                props.onChange(id);
              }}
              type="button"
            >
              {renderTemplateArt(id)}
              <div className="psb-starter-meta">
                <div className="psb-starter-meta__row">
                  <strong className="psb-starter-meta__name">{option.name}</strong>
                  {id === 'swiss-editorial-portfolio' ? (
                    <span className="psb-starter-badge">{text.starterDefaultBadge}</span>
                  ) : null}
                </div>
                <p className="psb-starter-meta__desc">{option.desc}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="psb-starter-detail-box" data-psb="starter-detail-box">
        <div className="psb-starter-detail-head">
          <span className="psb-starter-detail-title">
            {extraCopy.previewSummaryTitle} · {selectedOption.name}
          </span>
          <button
            aria-expanded={detailOpen}
            className="psb-starter-detail-toggle"
            data-psb="starter-detail-toggle"
            onClick={() => {
              setDetailOpen((open) => !open);
            }}
            type="button"
          >
            {detailOpen ? extraCopy.previewToggleHide : extraCopy.previewToggleShow}
          </button>
        </div>
        {detailOpen ? (
          <div className="psb-starter-detail-body">
            <div className="psb-starter-pages-row">
              <span className="psb-starter-detail-label">{extraCopy.previewHeadingPages}</span>
              {selectedDetail.pages.map((pageTitle) => (
                <span className="psb-starter-page-chip" key={pageTitle}>
                  {pageTitle}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
