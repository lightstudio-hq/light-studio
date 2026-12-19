/**
 * 双轨视觉截图与 DOM/像素审计统一接口（Wave 2-0 / ADR-0110 §4）。
 *
 * 边界约束（F1）：本文件属于 `@psb/skill-cli`（L8），严禁导入任何 `apps/*` 包或文件。
 * 桌面端通过 `KernelDeps.visualCaptureProvider`、`PSB_DESKTOP_CAPTURE_URL`/`PSB_DESKTOP_CAPTURE_TOKEN`
 * 或 `desktop-capture.json` 环回指针桥接 Electron 离屏截图；CLI/服务器走本地无头浏览器探测。
 */

export type VisualCaptureBackend =
  'desktop-electron' | 'headless-chromium' | 'injected' | 'unavailable';

export type VisualCaptureFormat = 'webp' | 'png';

export type VisualPreviewTone = 'dark' | 'light';

export interface VisualCaptureViewport {
  readonly name: 'desktop' | 'mobile' | 'thumb' | (string & {});
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor?: number;
  readonly fullPage?: boolean;
  readonly tone?: VisualPreviewTone;
}

export const STANDARD_AUDIT_VIEWPORTS: readonly VisualCaptureViewport[] = [
  { name: 'desktop', width: 1200, height: 800, deviceScaleFactor: 1, fullPage: false },
  { name: 'mobile', width: 390, height: 844, deviceScaleFactor: 2, fullPage: false },
];

export interface VisualCaptureRequest {
  /** 自包含 HTML 文档或仅限 127.0.0.1 的环回 http(s) URL。 */
  readonly target:
    | {
        readonly kind: 'html';
        readonly html: string;
        readonly baseUrl?: string;
        readonly csp?: string;
      }
    | { readonly kind: 'url'; readonly url: string };
  readonly viewports: readonly VisualCaptureViewport[];
  readonly format?: VisualCaptureFormat;
  readonly quality?: number;
  readonly timeoutMs?: number;
  readonly waitForMs?: number;
  readonly reducedMotion?: boolean;
}

export interface VisualDomMetrics {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly horizontalOverflowPx: number;
  readonly brokenImageCount: number;
  readonly totalImageCount: number;
  readonly emptySectionCount: number;
  readonly textLength: number;
  readonly invisibleTextCount: number;
  readonly consoleErrorCount: number;
  readonly pageErrorCount: number;
  readonly consoleErrors: readonly string[];
}

export interface VisualPixelMetrics {
  readonly width: number;
  readonly height: number;
  readonly lumaAvg: number;
  readonly lumaMin: number;
  readonly lumaMax: number;
  readonly isBlankFrame: boolean;
}

export interface VisualCaptureViewportResult {
  readonly viewport: VisualCaptureViewport;
  readonly ok: boolean;
  readonly mimeType: 'image/webp' | 'image/png';
  readonly base64: string;
  readonly bytes: number;
  readonly domMetrics?: VisualDomMetrics;
  readonly pixelMetrics?: VisualPixelMetrics;
  readonly error?: string;
}

export interface VisualCaptureResult {
  readonly available: boolean;
  readonly backend: VisualCaptureBackend;
  readonly viewports: readonly VisualCaptureViewportResult[];
  readonly reason?: string;
}

export interface VisualCaptureProvider {
  readonly backend: VisualCaptureBackend;
  capture(request: VisualCaptureRequest): Promise<VisualCaptureResult>;
}

export interface DesktopCapturePointer {
  readonly version: 1;
  readonly url: string;
  readonly token: string;
  readonly pid: number;
  readonly updatedAt: string;
}

export const DESKTOP_CAPTURE_POINTER_FILE = 'desktop-capture.json';
export const PSB_DESKTOP_CAPTURE_URL_ENV = 'PSB_DESKTOP_CAPTURE_URL';
export const PSB_DESKTOP_CAPTURE_TOKEN_ENV = 'PSB_DESKTOP_CAPTURE_TOKEN';
export const PSB_HEADLESS_BROWSER_ENV = 'PSB_HEADLESS_BROWSER';
