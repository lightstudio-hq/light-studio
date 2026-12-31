/**
 * 导航与动线白板页（1:1 原型 `#ed-board-view` 路由宿主 `#/pages?view=board` 与 `#/navigation`）：
 * 委托 `FlowWhiteboard` 渲染共享全屏顶栏的交互式站点动线画布（真实出边、多链接圆点、
 * 全图 BFS 孤岛排查、缩放与适应视口、全站页脚、新建页面、卡片操作与只读锁保护）。
 */
import type { ReactElement } from 'react';

import type { StudioClient } from '../data/client.js';
import type { LockSnapshotView, PageSummaryView, WorkSummaryView } from '../data/types.js';
import { FlowWhiteboard } from '../features/navigation/FlowWhiteboard.js';
import type { NavigationSourceEntry } from '../features/navigation/navigation-model.js';
import type { PageOutgoingLink } from './pages-page-model.js';

export interface NavigationPageProps {
  readonly projectRoot?: string;
  readonly schemaVersion?: number;
  readonly client: StudioClient;
  readonly navigation: readonly NavigationSourceEntry[];
  readonly pages: readonly PageSummaryView[];
  readonly addresses: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly locales: readonly string[];
  readonly sourceLocale: string;
  readonly locale: string;
  readonly works?: readonly WorkSummaryView[];
  readonly lock?: LockSnapshotView | null;
  readonly readOnly?: boolean;
  readonly preloadedOutgoingByPageId?: Readonly<Record<string, readonly PageOutgoingLink[]>>;
  readonly hideModeTabsInCenterPortal?: boolean;
  readonly onSaved?: () => void;
}

export function NavigationPage(props: NavigationPageProps): ReactElement {
  return (
    <div className="psb-navigation-page" data-psb="navigation-page">
      <FlowWhiteboard
        {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
        addresses={props.addresses}
        client={props.client}
        currentView="board"
        {...(props.hideModeTabsInCenterPortal === undefined
          ? {}
          : { hideModeTabsInCenterPortal: props.hideModeTabsInCenterPortal })}
        locales={props.locales}
        {...(props.lock === undefined ? {} : { lock: props.lock })}
        navigation={props.navigation}
        {...(props.onSaved === undefined ? {} : { onSaved: props.onSaved })}
        pages={props.pages}
        {...(props.preloadedOutgoingByPageId === undefined
          ? {}
          : { preloadedOutgoingByPageId: props.preloadedOutgoingByPageId })}
        {...(props.readOnly === undefined ? {} : { readOnly: props.readOnly })}
        {...(props.schemaVersion === undefined ? {} : { schemaVersion: props.schemaVersion })}
        sourceLocale={props.sourceLocale}
        works={props.works ?? []}
      />
    </div>
  );
}
