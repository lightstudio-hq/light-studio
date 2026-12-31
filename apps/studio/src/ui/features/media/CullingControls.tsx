import type { ReactElement } from 'react';
import { CheckIcon, CircleIcon, CloseIcon, StarIcon, Switch } from '@psb/ui-kit';
import { messages, useUiLanguage } from '../../app/messages.js';
import type { AssetPickFlagView, AssetRatingView } from '../../data/types.js';
import type { CullingPatch } from './culling-model.js';

export type { CullingPatch };

export function CullingCornerBadges(props: {
  readonly rating: AssetRatingView | undefined;
  readonly pickFlag: AssetPickFlagView | undefined;
}): ReactElement | null {
  useUiLanguage();
  const rating = props.rating ?? 0;
  const flag = props.pickFlag ?? 'unflagged';
  if (rating === 0 && flag === 'unflagged') {
    return null;
  }
  return (
    <div
      className="psb-cull-badges"
      data-has-rejected={flag === 'rejected' ? 'true' : undefined}
      data-psb="cull-corner-badges"
    >
      {rating > 0 ? (
        <span
          aria-label={messages.culling.ratingStars.replace('{n}', String(rating))}
          className="psb-cull-pill"
          data-psb="cull-badge-rating"
          title={messages.culling.ratingStars.replace('{n}', String(rating))}
        >
          <StarIcon filled size={12} />
          <span>{rating}</span>
        </span>
      ) : null}
      {flag === 'picked' ? (
        <span
          aria-label={messages.culling.flagPicked}
          className="psb-cull-pill"
          data-flag="picked"
          data-psb="cull-badge-flag"
          title={messages.culling.flagPicked}
        >
          <CheckIcon size={12} />
        </span>
      ) : flag === 'rejected' ? (
        <span className="psb-cull-pill" data-flag="rejected" data-psb="cull-badge-flag">
          <CloseIcon size={12} />
          <span>{messages.culling.flagRejected}</span>
        </span>
      ) : null}
    </div>
  );
}

const STAR_VALUES: readonly AssetRatingView[] = [1, 2, 3, 4, 5];

export function CullingToolbar(props: {
  readonly rating: AssetRatingView;
  readonly pickFlag: AssetPickFlagView;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly autoAdvance?: boolean;
  readonly onAutoAdvanceChange?: (next: boolean) => void;
  readonly onUpdate: (patch: CullingPatch) => void;
  readonly testPrefix?: string;
}): ReactElement {
  useUiLanguage();
  const prefix = props.testPrefix ?? 'cull';
  const compact = props.compact === true;

  return (
    <div
      className={compact ? 'psb-cull-bar psb-cull-bar--compact' : 'psb-cull-bar'}
      data-psb={`${prefix}-bar`}
    >
      <div aria-label={messages.culling.ratingLabel} className="psb-cull-group" role="group">
        {STAR_VALUES.map((star) => {
          const active = props.rating >= star;
          return (
            <button
              aria-label={messages.culling.ratingStars.replace('{n}', String(star))}
              aria-pressed={props.rating === star}
              className="psb-cull-btn"
              data-active={String(active)}
              data-psb={`${prefix}-rate-${star}`}
              disabled={props.disabled}
              key={star}
              onClick={() => props.onUpdate({ rating: props.rating === star ? 0 : star })}
              title={`${messages.culling.ratingStars.replace('{n}', String(star))} (${star})`}
              type="button"
            >
              <StarIcon filled={active} size={14} /> {star}
            </button>
          );
        })}
        <button
          aria-label={messages.culling.ratingClear}
          className="psb-cull-btn"
          data-active={String(props.rating === 0)}
          data-psb={`${prefix}-rate-0`}
          disabled={props.disabled || props.rating === 0}
          onClick={() => props.onUpdate({ rating: 0 })}
          title={`${messages.culling.ratingClear} (0)`}
          type="button"
        >
          0
        </button>
      </div>

      <div aria-label={messages.culling.pickLabel} className="psb-cull-group" role="group">
        <button
          aria-pressed={props.pickFlag === 'picked'}
          className="psb-cull-btn"
          data-active={String(props.pickFlag === 'picked')}
          data-psb={`${prefix}-flag-picked`}
          data-tone="picked"
          disabled={props.disabled}
          onClick={() => props.onUpdate({ pickFlag: 'picked' })}
          title={`${messages.culling.flagPicked} (P)`}
          type="button"
        >
          <CheckIcon size={12} /> {messages.culling.flagPicked}
        </button>
        <button
          aria-pressed={props.pickFlag === 'rejected'}
          className="psb-cull-btn"
          data-active={String(props.pickFlag === 'rejected')}
          data-psb={`${prefix}-flag-rejected`}
          data-tone="rejected"
          disabled={props.disabled}
          onClick={() => props.onUpdate({ pickFlag: 'rejected' })}
          title={`${messages.culling.flagRejected} (X)`}
          type="button"
        >
          <CloseIcon size={12} /> {messages.culling.flagRejected}
        </button>
        <button
          aria-pressed={props.pickFlag === 'unflagged'}
          className="psb-cull-btn"
          data-active={String(props.pickFlag === 'unflagged')}
          data-psb={`${prefix}-flag-unflagged`}
          disabled={props.disabled || props.pickFlag === 'unflagged'}
          onClick={() => props.onUpdate({ pickFlag: 'unflagged' })}
          title={`${messages.culling.flagUnflagged} (U)`}
          type="button"
        >
          <CircleIcon size={12} /> {messages.culling.flagUnflagged}
        </button>
      </div>

      {props.onAutoAdvanceChange !== undefined ? (
        <div className="psb-cull-toggle" data-psb={`${prefix}-auto-advance`}>
          <Switch
            checked={props.autoAdvance === true}
            dataPsb={`${prefix}-auto-advance-switch`}
            disabled={props.disabled === true}
            label={messages.culling.autoAdvance}
            onCheckedChange={(checked) => props.onAutoAdvanceChange?.(checked)}
          />
        </div>
      ) : null}
    </div>
  );
}
