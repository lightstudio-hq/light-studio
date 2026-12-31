/**
 * AssetCard——素材卡片（4:3 媒体位 + 标题 + 元信息）。
 *
 * 图片经 object URL 传入（取图与释放归宿主的数据层）；URL 为空或加载失败
 * 时显示文件名占位，绝不回退到假图。视频只显示类型图标，不取首帧。
 * 勾选框与打开大图分离：勾选进多选，点卡片打开灯箱。
 */
import { useState } from 'react';
import type { ReactElement } from 'react';

import { Checkbox } from './checkbox.js';
import { CheckIcon, PlayIcon } from './icons.js';

export type AssetCardKind = 'image' | 'video';

export interface AssetCardProps {
  readonly title: string;
  readonly fallbackLabel: string;
  readonly meta?: string;
  readonly imageUrl?: string | null;
  readonly kind?: AssetCardKind;
  readonly selected?: boolean;
  readonly selectionLabel?: string;
  readonly onSelect?: (selected: boolean) => void;
  readonly openLabel?: string;
  readonly onOpen?: () => void;
  readonly usageLabel?: string | undefined;
}

export function AssetCard(props: AssetCardProps): ReactElement {
  const kind = props.kind ?? 'image';
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const trimmedUrl = typeof props.imageUrl === 'string' ? props.imageUrl.trim() : '';
  const imageUrl = kind === 'video' || trimmedUrl.length === 0 ? null : trimmedUrl;
  const failed = imageUrl !== null && failedUrl === imageUrl;
  const imageState =
    kind === 'video'
      ? 'video'
      : imageUrl === null || failed
        ? failed
          ? 'failed'
          : 'placeholder'
        : 'ready';

  return (
    <article
      className="psb-asset-card"
      data-image={imageState}
      data-kind={kind}
      data-psb="asset-card"
      data-selected={props.selected === true ? 'true' : undefined}
    >
      {props.onSelect === undefined ? null : (
        <div className="psb-asset-card-select">
          <Checkbox
            ariaLabel={props.selectionLabel ?? props.title}
            checked={props.selected === true}
            dataPsb="asset-card-select"
            onCheckedChange={(nextChecked) => {
              props.onSelect?.(nextChecked);
            }}
          />
        </div>
      )}
      <button
        className="psb-asset-card-open"
        data-psb="asset-card-open"
        onClick={props.onOpen}
        type="button"
        aria-label={props.openLabel ?? props.title}
      >
        <span className="psb-asset-card-media">
          {kind === 'video' ? (
            <span aria-hidden="true" className="psb-asset-card-video" data-psb="asset-card-video">
              <PlayIcon filled size={18} />
            </span>
          ) : imageState === 'ready' ? (
            <img
              alt={props.title}
              className="psb-asset-card-image"
              onError={() => {
                setFailedUrl(imageUrl);
              }}
              src={imageUrl ?? undefined}
            />
          ) : (
            <span className="psb-asset-card-fallback" data-psb="asset-card-fallback">
              {props.fallbackLabel}
            </span>
          )}
          {props.selected === true ? (
            <span aria-hidden="true" className="psb-asset-card-corner" data-psb="asset-card-corner">
              <CheckIcon size={12} weight="bold" />
            </span>
          ) : null}
        </span>
        <span className="psb-asset-card-body">
          <span className="psb-asset-card-title">{props.title}</span>
          {props.meta === undefined ? null : (
            <span className="psb-asset-card-meta">{props.meta}</span>
          )}
        </span>
      </button>
      {props.usageLabel === undefined ? null : (
        <span className="psb-asset-card-usage">{props.usageLabel}</span>
      )}
    </article>
  );
}
