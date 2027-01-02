/**
 * 只读锁状态探测与纯大白话失败解释（U3 共享）。
 *
 * - 只通过 StudioClientContext / 可选 client 读取 `.lock` 状态，不要求在 StudioApp 之外抛错，
 *   确保 SSR 纯视图单测（`renderToStaticMarkup`）无需包 Provider 也能稳定渲染。
 * - 错误文案完全使用普通摄影师能听懂的表述，不暴露技术名词、校验字段路径或文件内部结构。
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { pickText, type Locale } from '../../app/messages.js';
import type { StudioClient } from '../../data/client.js';
import { StudioClientContext } from '../../data/context.js';
import type { ApiFailure, LockSnapshotView, StatePayload } from '../../data/types.js';

export interface ReadOnlyLockState {
  readonly locked: boolean;
  readonly lock: LockSnapshotView | null;
  readonly lockUnreadable?: boolean;
  readonly refreshLock: () => Promise<LockSnapshotView | null>;
}

function isCorruptLockState(state: StatePayload): boolean {
  if (state.lockUnreadable === true) {
    return true;
  }
  return (state.problems ?? []).some((problem) => problem.path === '.lock');
}

/** 探测项目是否被其它进程锁定（`.lock` 存在或损坏不可读即只读，写操作一律禁止）。 */
export function useReadOnlyLock(
  clientOverride?: StudioClient | null,
  externalReadOnly = false,
): ReadOnlyLockState {
  const contextClient = useContext(StudioClientContext);
  const client = clientOverride === undefined ? contextClient : clientOverride;
  const [lock, setLock] = useState<LockSnapshotView | null>(null);
  const [lockUnreadable, setLockUnreadable] = useState(false);
  const aliveRef = useRef(true);
  const reqSeqRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      reqSeqRef.current += 1;
    };
  }, []);

  const refreshLock = useCallback(async (): Promise<LockSnapshotView | null> => {
    if (client === null) {
      return null;
    }
    const seq = ++reqSeqRef.current;
    let result: Awaited<ReturnType<StudioClient['state']>>;
    try {
      result = await client.state();
    } catch {
      return null;
    }
    if (!aliveRef.current || seq !== reqSeqRef.current) {
      return null;
    }
    if (!result.ok) {
      if (result.errorKind === 'locked' || result.errorKind === 'readonly') {
        setLockUnreadable(true);
      }
      return null;
    }
    const nextLock = result.value.lock ?? null;
    setLock(nextLock);
    setLockUnreadable(isCorruptLockState(result.value));
    return nextLock;
  }, [client]);

  useEffect(() => {
    if (client === null) {
      reqSeqRef.current += 1;
      return;
    }
    let cancelled = false;
    const sync = (): void => {
      const seq = ++reqSeqRef.current;
      void client
        .state()
        .then((result) => {
          if (cancelled || !aliveRef.current || seq !== reqSeqRef.current) {
            return;
          }
          if (!result.ok) {
            if (result.errorKind === 'locked' || result.errorKind === 'readonly') {
              setLockUnreadable(true);
            }
            return;
          }
          setLock(result.value.lock ?? null);
          setLockUnreadable(isCorruptLockState(result.value));
        })
        .catch(() => undefined);
    };
    sync();
    const onStateChanged = (): void => {
      sync();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('psb:state-changed', onStateChanged);
    }
    return () => {
      cancelled = true;
      reqSeqRef.current += 1;
      if (typeof window !== 'undefined') {
        window.removeEventListener('psb:state-changed', onStateChanged);
      }
    };
  }, [client]);

  const hasLocalLock = client !== null && (lock !== null || lockUnreadable) && !externalReadOnly;
  useEffect(() => {
    if (!hasLocalLock || typeof window === 'undefined') {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshLock();
    }, 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [hasLocalLock, refreshLock]);

  const effectiveLock = client === null ? null : lock;
  const effectiveUnreadable = client === null ? false : lockUnreadable;
  return {
    locked: externalReadOnly || effectiveLock !== null || effectiveUnreadable,
    lock: effectiveLock,
    lockUnreadable: effectiveUnreadable,
    refreshLock,
  };
}

interface FailureMessages {
  readonly locked: string;
  readonly version: string;
  readonly preconditionReferenced: string;
  readonly preconditionHasChildren: string;
  readonly preconditionCycle: string;
  readonly preconditionNotFound: string;
  readonly preconditionCover: string;
  readonly preconditionSingleAssetConflict: string;
  readonly preconditionInvalidState: string;
  readonly preconditionOther: string;
  readonly usage: string;
  readonly schema: string;
  readonly diagnostics: string;
  readonly env: string;
  readonly fallback: string;
}

const FAILURE_TABLES: Readonly<Record<Locale, FailureMessages>> = {
  'zh-CN': {
    locked: '当前有另一处正在读写这个站点文件夹，已暂时转为只读保护模式，稍后再试。',
    version: '这个站点文件夹由更新版本的工具创建，当前版本仅支持查看，暂不能写入修改。',
    preconditionReferenced:
      '这件作品仍放在网站页面里展示，请先去「页面」里把它从对应板块移出后再操作。',
    preconditionHasChildren: '这个合集下面还有子合集，请先把子合集移走或删除后再删它。',
    preconditionCycle: '不能把合集放进自己或自己的下级合集里。',
    preconditionNotFound: '找不到对应的照片或条目，可能已被移走或删除，请刷新后重试。',
    preconditionCover: '选中的封面照片必须是这组照片里的成员之一。',
    preconditionSingleAssetConflict:
      '这张照片已经关联了另一件单图作品，不能重复绑定为多件单图作品。',
    preconditionInvalidState: '当前站点暂不支持直接保存这项改动，请检查站点状态或刷新后再试。',
    preconditionOther: '暂时无法完成这项操作，请核对当前内容状态后再试。',
    usage: '填写的内容不完整或超出了限制范围，请检查后再试。',
    schema: '填写的内容格式不符合要求（例如标题过长或必填项为空），请修改后再保存。',
    diagnostics: '内容核对发现需要处理的问题，请查看右侧提示。',
    env: '读写站点文件夹时受阻，请确认目录权限正常且未被其它软件占用。',
    fallback: '操作未能完成，请稍后重试。',
  },
  'zh-TW': {
    locked: '目前有另一處正在讀寫這個網站資料夾，已暫時轉為唯讀保護模式，請稍後再試。',
    version: '這個網站資料夾由更新版本的工具建立，目前版本僅支援檢視，暫時無法寫入修改。',
    preconditionReferenced:
      '這件作品仍放在網站頁面裡展示，請先去「頁面」裡把它從對應板塊移出後再操作。',
    preconditionHasChildren: '這個合集下面還有子合集，請先把子合集移走或刪除後再刪除它。',
    preconditionCycle: '不能把合集放進自己或自己的下級合集裡。',
    preconditionNotFound: '找不到對應的照片或條目，可能已被移走或刪除，請重新整理後重試。',
    preconditionCover: '選中的封面照片必須是這組照片裡的成員之一。',
    preconditionSingleAssetConflict:
      '這張照片已經關聯了另一件單圖作品，不能重複綁定為多件單圖作品。',
    preconditionInvalidState: '目前網站暫不支援直接儲存這項改動，請檢查網站狀態或重新整理後再試。',
    preconditionOther: '暫時無法完成這項操作，請核對目前內容狀態後再試。',
    usage: '填寫的內容不完整或超出了限制範圍，請檢查後再試。',
    schema: '填寫的內容格式不符合要求（例如標題過長或必填項為空），請修改後再儲存。',
    diagnostics: '內容核對發現需要處理的問題，請檢視右側提示。',
    env: '讀寫網站資料夾時受阻，請確認資料夾權限正常且未被其他軟體佔用。',
    fallback: '操作未能完成，請稍後重試。',
  },
  en: {
    locked: 'Another process is currently using this site folder. Editing is temporarily paused.',
    version: 'This site was created by a newer version of the app. Please update before saving.',
    preconditionReferenced:
      'This work is still placed on a site page. Remove it from the page first.',
    preconditionHasChildren:
      'This collection still contains sub-collections. Move or remove sub-collections first.',
    preconditionCycle: 'Cannot move a collection inside itself or its own sub-collection.',
    preconditionNotFound: 'The target photo or item could not be found. Try refreshing the page.',
    preconditionCover: 'The chosen cover photo must be one of the photos in this series.',
    preconditionSingleAssetConflict:
      'This photo is already linked to another single work and cannot be assigned twice.',
    preconditionInvalidState: 'This site folder needs to be upgraded or reopened before saving.',
    preconditionOther:
      'Could not complete this action right now. Please check the current state and try again.',
    usage: 'Some input is missing or exceeds the allowed format. Please check and try again.',
    schema:
      'The content format is incomplete or invalid. Check the title and fields before saving.',
    diagnostics: 'Site check reported an issue that needs attention before saving.',
    env: 'Could not read or write files on disk. Make sure the folder is accessible.',
    fallback: 'Operation failed. Please try again.',
  },
  ja: {
    locked:
      '別のプロセスがこのサイトフォルダーを使用中です。安全のため一時的に読み取り専用になっています。',
    version:
      'このサイトフォルダーは新しいバージョンのツールで作成されています。更新してから書き込んでください。',
    preconditionReferenced:
      'この作品はサイトページで使用中です。「ページ」側で該当ブロックの割り当てを外してから操作してください。',
    preconditionHasChildren:
      'このコレクションには子コレクションが残っています。先に移動または削除してください。',
    preconditionCycle: 'コレクションを自分自身や配下のコレクションの中へ移動することはできません。',
    preconditionNotFound:
      '対象の写真または項目が見つかりません。移動または削除された可能性があるため再読み込みしてください。',
    preconditionCover: '選択したカバー写真はこの組写真のメンバーである必要があります。',
    preconditionSingleAssetConflict:
      'この写真はすでに別の単写真作品に関連付けられているため、重複して設定できません。',
    preconditionInvalidState:
      '現在のサイト状態ではこの変更を直接保存できません。サイト状態を確認するか再読み込みしてください。',
    preconditionOther: '現在この操作を完了できません。内容の状態を確認して再試行してください。',
    usage: '入力内容が不足しているか許可範囲を超えています。確認して再試行してください。',
    schema:
      '入力形式が条件を満たしていません（タイトル文字数超過や必須項目の空欄など）。修正して保存してください。',
    diagnostics: 'サイト診断で対応が必要な問題が見つかりました。右側のヒントをご確認ください。',
    env: 'ディスク上のフォルダー読み書きに失敗しました。アクセス権限や他ソフトでの使用状況を確認してください。',
    fallback: '操作を完了できませんでした。しばらくしてから再試行してください。',
  },
};

/** 把服务端失败信封转成普通摄影师能理解的纯大白话说明（支持四语）。 */
export function explainStudioFailure(failure: ApiFailure): string {
  const copy = pickText(FAILURE_TABLES);
  switch (failure.errorKind) {
    case 'locked':
    case 'readonly':
      return copy.locked;
    case 'version':
      return copy.version;
    case 'precondition': {
      const reason = failure.precondition?.reason;
      if (reason === 'referenced') {
        return copy.preconditionReferenced;
      }
      if (reason === 'has-children') {
        return copy.preconditionHasChildren;
      }
      if (reason === 'parent-cycle' || reason === 'invalid-parent') {
        return copy.preconditionCycle;
      }
      if (reason === 'not-found') {
        return copy.preconditionNotFound;
      }
      if (reason === 'cover-not-in-members') {
        return copy.preconditionCover;
      }
      if (reason === 'single-asset-conflict') {
        return copy.preconditionSingleAssetConflict;
      }
      if (reason === 'invalid-state') {
        return copy.preconditionInvalidState;
      }
      return copy.preconditionOther;
    }
    case 'usage':
      return copy.usage;
    case 'schema':
      return copy.schema;
    case 'diagnostics':
      return copy.diagnostics;
    case 'env':
      return copy.env;
    default:
      return copy.fallback;
  }
}
