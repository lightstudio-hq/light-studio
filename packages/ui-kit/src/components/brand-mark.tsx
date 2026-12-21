/**
 * BrandMark——Light Studio（光影工坊）唯一官方双画幅叠透圆日标志（I-M04）。
 *
 * 与 `apps/studio/public/favicon.svg` 及 `.github/assets/logo.png` 保持同一套深蓝黑微渐变底板、
 * 暖铂金象牙后框、落日琥珀前框与交叠柔白画窗几何比例；使用 `useId()` 隔离渐变 ID，
 * 避免同页多实例冲突；中心柔白窗高度精确锁定在两框交叠区间内（y=25..37，零溢出）。
 */
import { useId } from 'react';
import type { ReactElement } from 'react';

export interface BrandMarkProps {
  /** 标志边长（像素），默认 22。 */
  readonly size?: number;
  readonly className?: string;
  /** 可选无障碍标签；不传时视为纯装饰（`aria-hidden="true"`）。 */
  readonly label?: string;
}

export function BrandMark(props: BrandMarkProps): ReactElement {
  const { size = 22, className, label } = props;
  const uid = useId().replace(/:/g, '');
  const bgId = `ls-bm-bg-${uid}`;
  const backId = `ls-bm-back-${uid}`;
  const frontId = `ls-bm-front-${uid}`;

  return (
    <svg
      aria-hidden={label === undefined ? 'true' : undefined}
      aria-label={label}
      className={className === undefined ? 'psb-brand-mark-svg' : `psb-brand-mark-svg ${className}`}
      data-psb="brand-mark"
      fill="none"
      focusable="false"
      height={size}
      role={label === undefined ? undefined : 'img'}
      viewBox="0 0 64 64"
      width={size}
    >
      <defs>
        <linearGradient id={bgId} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="#1d2232" />
          <stop offset="100%" stopColor="#0f121a" />
        </linearGradient>
        <linearGradient id={backId} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="#f0ead8" />
          <stop offset="100%" stopColor="#b8b09c" />
        </linearGradient>
        <linearGradient id={frontId} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="#ffd875" />
          <stop offset="100%" stopColor="#ee8833" />
        </linearGradient>
      </defs>
      <rect
        fill={`url(#${bgId})`}
        height="60"
        rx="14"
        stroke="#2c3347"
        strokeWidth="1.2"
        width="60"
        x="2"
        y="2"
      />
      <rect fill="#fff6e3" height="12" rx="1.8" width="16" x="24" y="25" />
      <circle cx="32" cy="31" fill="#141722" r="3.2" />
      <rect
        fill="none"
        height="21"
        rx="4.5"
        stroke={`url(#${backId})`}
        strokeWidth="3.2"
        width="27"
        x="13"
        y="16"
      />
      <rect
        fill="none"
        height="21"
        rx="4.5"
        stroke={`url(#${frontId})`}
        strokeWidth="3.2"
        width="27"
        x="24"
        y="25"
      />
    </svg>
  );
}
