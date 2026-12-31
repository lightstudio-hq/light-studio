/**
 * DiagnosisList——诊断列表（展示型）。
 *
 * - 不格式化文案：`message` / `targetLabel` / `evidencePath` 都是调用方给的字符串（P-Q07）。
 * - `onJump` 提供时，条目消息渲染为按钮；跳转标识取 `evidencePath ?? targetLabel`，
 *   由调用方把它映射到自己的定位路由（本包不做业务判断）。
 * - `evidencePath` 截断显示，完整路径放 Tooltip（`@base-ui/react` 行为基元）。
 */
import { Tooltip } from '@base-ui/react/tooltip';
import type { ReactElement } from 'react';

import type { DiagnosisView } from './diagnosis-view.js';

export interface DiagnosisListProps {
  readonly items: readonly DiagnosisView[];
  readonly onJump?: (path: string) => void;
}

export function DiagnosisList(props: DiagnosisListProps): ReactElement {
  const { items, onJump } = props;
  return (
    <Tooltip.Provider delay={200}>
      <ul className="psb-diagnosis-list" data-psb="diagnosis-list">
        {items.map((item, index) => {
          const jumpPath = item.evidencePath ?? item.targetLabel;
          return (
            <li
              className="psb-diagnosis-item"
              data-severity={item.severity}
              key={`${item.code}:${item.targetLabel}:${String(index)}`}
            >
              {onJump === undefined ? (
                <span className="psb-diagnosis-message">{item.message}</span>
              ) : (
                <button
                  className="psb-diagnosis-message"
                  data-psb="diagnosis-message"
                  type="button"
                  onClick={() => {
                    onJump(jumpPath);
                  }}
                >
                  {item.message}
                </button>
              )}
              <span className="psb-diagnosis-target">{item.targetLabel}</span>
              {item.evidencePath === undefined ? null : (
                <EvidencePathTip path={item.evidencePath} />
              )}
            </li>
          );
        })}
      </ul>
    </Tooltip.Provider>
  );
}

/** 单条证据路径：截断显示，悬停出完整路径。独立成组件是为了把 Tooltip 的行为留在渲染期。 */
function EvidencePathTip(props: { path: string }): ReactElement {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger className="psb-diagnosis-evidence" type="button">
        {props.path}
      </Tooltip.Trigger>
      <Tooltip.Portal className="psb-dialog-portal">
        <Tooltip.Positioner className="psb-tooltip-positioner">
          <Tooltip.Popup className="psb-tooltip">{props.path}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
