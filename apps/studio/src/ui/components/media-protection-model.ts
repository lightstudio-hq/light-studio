import type {
  ExifFrameFieldsView,
  MediaProtectionSettingsView,
  WatermarkSettingsView,
} from '../data/types.js';

export const DEFAULT_MEDIA_PROTECTION: MediaProtectionSettingsView = {
  watermark: {
    enabled: false,
    mode: 'text',
    text: '',
    position: 'bottom-right',
    opacity: 0.45,
    scale: 0.16,
    margin: 0.03,
    logoAssetId: null,
    logoPath: null,
  },
  exifFrame: {
    enabled: false,
    theme: 'paper',
    borderRatio: 0.12,
    fields: {
      camera: true,
      lens: true,
      exposure: true,
      year: false,
      title: true,
      author: true,
    },
  },
  antiTheft: {
    enabled: false,
    disableContextMenu: true,
    disableDrag: true,
    noticeText: '',
  },
};

export function normalizeMediaProtection(raw: MediaProtectionSettingsView | undefined): {
  readonly watermark: WatermarkSettingsView;
  readonly exifFrame: {
    readonly enabled: boolean;
    readonly theme: 'paper' | 'ink';
    readonly borderRatio: number;
    readonly fields: ExifFrameFieldsView;
  };
  readonly antiTheft: {
    readonly enabled: boolean;
    readonly disableContextMenu: boolean;
    readonly disableDrag: boolean;
    readonly noticeText: string;
  };
} {
  const wm = raw?.watermark;
  const ef = raw?.exifFrame;
  const at = raw?.antiTheft;
  return {
    watermark: {
      enabled: wm?.enabled ?? false,
      mode: wm?.mode ?? 'text',
      text: wm?.text ?? '',
      position: wm?.position ?? 'bottom-right',
      opacity: wm?.opacity ?? 0.45,
      scale: wm?.scale ?? 0.16,
      margin: wm?.margin ?? 0.03,
      logoAssetId: wm?.logoAssetId ?? null,
      logoPath: wm?.logoPath ?? null,
    },
    exifFrame: {
      enabled: ef?.enabled ?? false,
      theme: ef?.theme ?? 'paper',
      borderRatio: ef?.borderRatio ?? 0.12,
      fields: {
        camera: ef?.fields?.camera ?? true,
        lens: ef?.fields?.lens ?? true,
        exposure: ef?.fields?.exposure ?? true,
        year: ef?.fields?.year ?? false,
        title: ef?.fields?.title ?? true,
        author: ef?.fields?.author ?? true,
      },
    },
    antiTheft: {
      enabled: at?.enabled ?? false,
      disableContextMenu: at?.disableContextMenu ?? true,
      disableDrag: at?.disableDrag ?? true,
      noticeText: at?.noticeText ?? '',
    },
  };
}
