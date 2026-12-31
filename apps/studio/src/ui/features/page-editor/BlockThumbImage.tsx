/**
 * 板块卡片真实静态缩略图组件（支持深浅明暗切换 + 视口懒加载 + 404 回落线框 SVG）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { StudioClient } from '../../data/client.js';
import type { BlockPreviewTone } from '../../data/types.js';
import type { BlockManifestView } from './block-editor-model.js';
import {
  acquireBlockThumbUrl,
  blockThumbCacheKey,
  blockThumbRequestFor,
  releaseBlockThumbUrl,
} from './block-thumb-cache.js';

export interface BlockThumbImageProps {
  readonly block: BlockManifestView;
  readonly variantId?: string | undefined;
  readonly tone: BlockPreviewTone;
  readonly client?: StudioClient | undefined;
  readonly fallback: ReactElement;
}

export function BlockThumbImage(props: BlockThumbImageProps): ReactElement {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const request = useMemo(
    () => blockThumbRequestFor(props.block, props.tone, props.variantId),
    [props.block, props.tone, props.variantId],
  );
  const key = useMemo(() => blockThumbCacheKey(request), [request]);

  const [inView, setInView] = useState<boolean>(() => typeof IntersectionObserver === 'undefined');
  const [resolved, setResolved] = useState<{ readonly key: string; readonly url: string | null }>(
    () => ({ key: '', url: null }),
  );
  const [failedKey, setFailedKey] = useState<string>('');

  useEffect(() => {
    if (inView || typeof IntersectionObserver === 'undefined') return;
    const node = containerRef.current;
    if (node === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '180px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView]);

  useEffect(() => {
    if (!inView) return;
    let active = true;
    let acquired = false;

    void acquireBlockThumbUrl(props.client, request).then((url) => {
      if (!active) {
        if (url !== null) {
          releaseBlockThumbUrl(key);
        }
        return;
      }
      if (url !== null) {
        acquired = true;
      }
      setResolved({ key, url });
    });

    return () => {
      active = false;
      if (acquired) {
        releaseBlockThumbUrl(key);
      }
    };
  }, [inView, key, props.client, request]);

  const activeUrl = resolved.key === key && failedKey !== key ? resolved.url : null;

  return (
    <span
      className="psb-tpl-thumb-media"
      data-tone={props.tone}
      data-variant={request.variantId}
      ref={containerRef}
    >
      {activeUrl !== null ? (
        <img
          alt=""
          className="psb-tpl-thumb-img"
          data-psb="block-thumb-img"
          data-tone={props.tone}
          decoding="async"
          loading="lazy"
          onError={() => setFailedKey(key)}
          src={activeUrl}
        />
      ) : (
        props.fallback
      )}
    </span>
  );
}
