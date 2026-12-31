/**
 * 动线白板页面节点卡片（1:1 原型 `.board-card`）：
 * - 头部：首页标识图标 + 标题 + 更多操作菜单（进入编辑 / 导航开关 / 复制 / 设为首页 / 删除）；
 * - 信息带：页面地址 + 导航进出状态文字（不使用彩色状态胶囊）；
 * - 主体：页面出边（带 `.anchor-dot` 起点圆点）、作品/外链/页内锚点文本行、追加连线圆点；
 * - 底部：孤岛「放入顶栏」或出入计数 + 一键「编辑此页」。
 */
import { memo } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactElement } from 'react';
import { ArrowRightIcon, EditIcon, HomeIcon, Menu, MoreHorizontalIcon, Tooltip } from '@psb/ui-kit';

import { interpolate, messages, pickText, useUiLanguage, type Locale } from '../../app/messages.js';
import { pageEditorHash } from '../../app/router.js';
import type { PageSummaryView } from '../../data/types.js';
import { canOfferDeletePage, canOfferSetHome } from '../../routes/pages-page-model.js';
import type { BoardSourceSlotSpec, PageOutgoingLink } from '../../routes/pages-page-model.js';
import { boardText, formatBoardMsg } from '../page-editor/board-messages.js';

interface BoardCardLocaleCopy {
  readonly flowSummary: string;
  readonly linkToPage: string;
  readonly linkFromAria: string;
  readonly dragOrClickToLink: string;
}

const BOARD_CARD_TEXT: Readonly<Record<Locale, BoardCardLocaleCopy>> = {
  'zh-CN': {
    flowSummary: '进 {incoming} · 出 {outgoing}',
    linkToPage: '连向其他页面',
    linkFromAria: '从「{title}」连出跳转',
    dragOrClickToLink: '拖拽或点击连向目标页',
  },
  'zh-TW': {
    flowSummary: '進 {incoming} · 出 {outgoing}',
    linkToPage: '連向其他頁面',
    linkFromAria: '從「{title}」連出跳轉',
    dragOrClickToLink: '拖曳或點擊連向目標頁',
  },
  en: {
    flowSummary: 'In {incoming} · Out {outgoing}',
    linkToPage: 'Link to page',
    linkFromAria: 'Link {title} to a page',
    dragOrClickToLink: 'Drag or click a card to link',
  },
  ja: {
    flowSummary: '入 {incoming} · 出 {outgoing}',
    linkToPage: '他のページへリンク',
    linkFromAria: '「{title}」から別ページへリンク',
    dragOrClickToLink: 'ドラッグまたはクリックしてリンク先を選択',
  },
};

export interface BoardCardProps {
  readonly page: PageSummaryView;
  readonly allPages: readonly PageSummaryView[];
  readonly posX: number;
  readonly posY: number;
  readonly address: string;
  readonly isHome: boolean;
  readonly inNav: boolean;
  readonly isOrphan: boolean;
  readonly isOrphanFocused: boolean;
  readonly isConnectSource: boolean;
  readonly isConnectCandidate: boolean;
  readonly activeSlotKey: string | null;
  readonly incomingCount: number;
  readonly outgoing: readonly PageOutgoingLink[];
  readonly pageEdges: readonly PageOutgoingLink[];
  readonly nonPageLinks: readonly PageOutgoingLink[];
  readonly readOnly: boolean;
  readonly busy: boolean;
  readonly registerCardEl: (pageId: string, el: HTMLElement | null) => void;
  readonly onStartCardDrag: (
    pageId: string,
    origX: number,
    origY: number,
    event: ReactPointerEvent<HTMLElement>,
  ) => void;
  readonly onCompleteConnect: (pageId: string) => void;
  readonly onSelfLinkAttempt: () => void;
  readonly onStartDot: (
    page: PageSummaryView,
    event: ReactPointerEvent<HTMLButtonElement>,
    slotKey: string,
    sourceSlot?: BoardSourceSlotSpec,
  ) => void;
  readonly onPutInNav: (page: PageSummaryView, putIn: boolean) => void;
  readonly onDuplicate: (page: PageSummaryView) => void;
  readonly onRequestSetHome: (page: PageSummaryView) => void;
  readonly onRequestDelete: (page: PageSummaryView) => void;
  readonly onLostPointerCapture?: () => void;
}

function BoardCardInner({
  page,
  allPages,
  posX,
  posY,
  address,
  isHome,
  inNav,
  isOrphan,
  isOrphanFocused,
  isConnectSource,
  isConnectCandidate,
  activeSlotKey,
  incomingCount,
  outgoing,
  pageEdges,
  nonPageLinks,
  readOnly,
  busy,
  registerCardEl,
  onStartCardDrag,
  onCompleteConnect,
  onSelfLinkAttempt,
  onStartDot,
  onPutInNav,
  onDuplicate,
  onRequestSetHome,
  onRequestDelete,
  onLostPointerCapture,
}: BoardCardProps): ReactElement {
  const lang = useUiLanguage();
  const bt = boardText(lang);
  const ct = pickText(BOARD_CARD_TEXT, lang);
  const text = messages.pages;
  const canDuplicate = page.kind !== 'home' && page.kind !== 'detail-preset';
  const canToggleNav = page.kind !== 'home' && page.kind !== 'detail-preset';
  const canSetHome = canOfferSetHome(page, allPages);
  const canDelete = canOfferDeletePage(page);

  const slugText = page.kind === 'home' ? '/' : address !== '' ? `/${address}` : '—';
  const isRoutineNavCard = inNav && !isHome && !isOrphan && !page.withdrawn;
  const statusTagText = page.withdrawn
    ? text.withdrawn
    : isOrphan
      ? bt.boardOrphanBadge
      : isHome
        ? bt.homeTag
        : inNav
          ? text.inNavigation
          : bt.sectionInnerPages;
  const flowSummary = interpolate(ct.flowSummary, {
    incoming: incomingCount,
    outgoing: outgoing.length,
  });

  return (
    <article
      ref={(node) => {
        registerCardEl(page.id, node);
      }}
      className={[
        'board-card',
        isHome ? 'is-home' : '',
        isOrphan ? 'is-orphan' : '',
        isOrphanFocused ? 'is-orphan-focus' : '',
        page.withdrawn ? 'is-withdrawn' : '',
        isConnectSource ? 'is-connect-source' : '',
        isConnectCandidate ? 'is-link-target' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-board-card-id={page.id}
      data-psb="board-card"
      onClick={(event) => {
        if (isConnectCandidate) {
          event.stopPropagation();
          onCompleteConnect(page.id);
          return;
        }
        if (isConnectSource) {
          const target = event.target as HTMLElement;
          if (!target.closest('button, a, .anchor-dot')) {
            event.stopPropagation();
            onSelfLinkAttempt();
          }
        }
      }}
      onDoubleClick={(event) => {
        if (isConnectCandidate || isConnectSource) return;
        const target = event.target as HTMLElement;
        if (target.closest('button, a, [role="menuitem"]')) return;
        if (typeof window !== 'undefined') {
          window.location.hash = pageEditorHash(page.id);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || isConnectCandidate) return;
        const target = event.target as HTMLElement;
        if (target.closest('button, a, .anchor-dot, [role="menuitem"]')) return;
        onStartCardDrag(page.id, posX, posY, event);
      }}
      onLostPointerCapture={() => {
        onLostPointerCapture?.();
      }}
      style={{ left: `${posX}px`, top: `${posY}px` }}
    >
      <header className="board-card-head">
        <div className="board-card-head-left">
          {isHome ? (
            <span aria-label={bt.homeTag} className="board-home-icon" title={bt.homeTag}>
              <HomeIcon size={14} />
            </span>
          ) : null}
          <strong className="board-card-title" title={page.title}>
            {page.title}
          </strong>
        </div>

        <Menu.Root>
          <Menu.Trigger
            aria-label={interpolate(text.menuAria, { title: page.title })}
            className="icon-btn icon-btn-sm board-card-more-btn"
            data-psb="board-card-menu"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            title={text.menuSummary}
          >
            <MoreHorizontalIcon size={14} />
          </Menu.Trigger>
          <Menu.Portal className="psb-dialog-portal">
            <Menu.Positioner
              align="end"
              className="psb-row-menu-positioner"
              side="bottom"
              sideOffset={4}
            >
              <Menu.Popup className="psb-row-menu-list">
                <Menu.LinkItem className="psb-row-menu-item" href={pageEditorHash(page.id)}>
                  {bt.boardEditPageBtn}
                </Menu.LinkItem>
                {canToggleNav ? (
                  <Menu.Item
                    className="psb-row-menu-item"
                    data-psb="board-card-toggle-nav"
                    disabled={readOnly || busy}
                    onClick={() => onPutInNav(page, !inNav)}
                  >
                    {inNav ? bt.removeFromNav : bt.addToNav}
                  </Menu.Item>
                ) : null}
                {canDuplicate ? (
                  <Menu.Item
                    className="psb-row-menu-item"
                    data-psb="board-card-duplicate"
                    disabled={readOnly || busy}
                    onClick={() => onDuplicate(page)}
                  >
                    {text.duplicate}
                  </Menu.Item>
                ) : null}
                {canSetHome ? (
                  <Menu.Item
                    className="psb-row-menu-item"
                    data-psb="board-card-set-home"
                    disabled={readOnly || busy}
                    onClick={() => onRequestSetHome(page)}
                  >
                    {bt.setHomeAction}
                  </Menu.Item>
                ) : null}
                {canDelete ? (
                  <Menu.Item
                    className="psb-row-menu-item psb-row-menu-item--danger"
                    data-psb="board-card-delete"
                    disabled={readOnly || busy}
                    onClick={() => onRequestDelete(page)}
                  >
                    {bt.deletePageAction}
                  </Menu.Item>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </header>

      <div className="board-card-meta">
        <span className="board-card-slug" title={slugText}>
          {slugText}
        </span>
        {isRoutineNavCard ? (
          <span className="psb-sr-only">{statusTagText}</span>
        ) : (
          <span
            className={
              page.withdrawn
                ? 'board-meta-tag is-withdrawn'
                : isOrphan
                  ? 'board-orphan-note'
                  : isHome
                    ? 'board-meta-tag is-home'
                    : 'board-meta-tag'
            }
          >
            {statusTagText}
          </span>
        )}
      </div>

      <div className="board-card-body">
        {pageEdges.length === 0 && nonPageLinks.length === 0 ? (
          <p className="board-card-empty">{bt.boardNoOutgoing}</p>
        ) : (
          <>
            {pageEdges.map((link, idx) => {
              const slotKey = `slot:${page.id}:${idx}:${link.blockInstanceId ?? ''}:${link.slotName ?? ''}`;
              return (
                <div className="board-blk-row" key={`page-out-${idx}-${link.slotName ?? 'b'}`}>
                  <span className="board-blk-label" title={`${link.sourceLabel} / ${link.label}`}>
                    <span className="board-blk-source">{link.sourceLabel}</span>
                    <ArrowRightIcon className="board-blk-arrow-icon" size={12} />
                    <span className="board-blk-arrow">{link.label}</span>
                  </span>
                  {readOnly || page.withdrawn ? null : (
                    <Tooltip
                      content={formatBoardMsg(bt.boardSlotSummary, { source: link.sourceLabel })}
                    >
                      <button
                        aria-label={`${bt.boardOutgoingTitle} ${link.sourceLabel}`}
                        className={`anchor-dot${activeSlotKey === slotKey ? ' is-active' : ''}`}
                        data-psb="board-anchor-dot"
                        data-slot-origin={link.linkOrigin ?? 'blockLink'}
                        onLostPointerCapture={() => {
                          onLostPointerCapture?.();
                        }}
                        onPointerDown={(event) =>
                          onStartDot(page, event, slotKey, {
                            ...(link.blockInstanceId === undefined
                              ? {}
                              : { blockInstanceId: link.blockInstanceId }),
                            ...(link.linkOrigin === 'blockLink' || link.linkOrigin === 'links'
                              ? { linkOrigin: link.linkOrigin }
                              : {}),
                            ...(link.slotName === undefined ? {} : { slotName: link.slotName }),
                            ...(link.entryIndex === undefined
                              ? {}
                              : { entryIndex: link.entryIndex }),
                          })
                        }
                        type="button"
                      />
                    </Tooltip>
                  )}
                </div>
              );
            })}

            {nonPageLinks.slice(0, 4).map((link, idx) => (
              <div
                className="board-blk-row is-non-page"
                data-non-page-type={link.targetType}
                key={`nonpage-${idx}-${link.targetId ?? link.url ?? idx}`}
              >
                <span className="board-blk-meta">
                  {bt.boardNonPageLabels[link.targetType] ?? link.targetType}
                </span>
                <span className="board-blk-label" title={link.url ?? link.label}>
                  {link.label}
                </span>
              </div>
            ))}
          </>
        )}

        {readOnly || page.withdrawn ? null : (
          <div className="board-add-dot-row">
            <span className="board-add-dot-label">{ct.linkToPage}</span>
            <Tooltip content={ct.dragOrClickToLink}>
              <button
                aria-label={interpolate(ct.linkFromAria, { title: page.title })}
                className={`anchor-dot is-add${activeSlotKey === `add:${page.id}` ? ' is-active' : ''}`}
                data-psb="board-anchor-dot-add"
                onLostPointerCapture={() => {
                  onLostPointerCapture?.();
                }}
                onPointerDown={(event) => onStartDot(page, event, `add:${page.id}`)}
                type="button"
              />
            </Tooltip>
          </div>
        )}
      </div>

      <footer className="board-card-foot">
        {isOrphan ? (
          <button
            className="btn btn-sm"
            data-psb="board-put-in-nav"
            disabled={readOnly || busy}
            onClick={(event) => {
              event.stopPropagation();
              onPutInNav(page, true);
            }}
            type="button"
          >
            {bt.boardPutInNav}
          </button>
        ) : (
          <span className="board-foot-flow">{flowSummary}</span>
        )}
        <a
          className="btn btn-sm btn-with-icon board-card-edit-btn"
          data-psb="board-card-edit"
          href={pageEditorHash(page.id)}
          onClick={(event) => event.stopPropagation()}
        >
          <EditIcon size={14} />
          <span>{bt.boardEditPageBtn}</span>
        </a>
      </footer>
    </article>
  );
}

export const BoardCard = memo(BoardCardInner);
