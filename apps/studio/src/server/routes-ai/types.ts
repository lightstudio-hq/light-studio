import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BlockPreviewAssetStore } from '../block-preview.js';
import type { RouterDeps } from '../routes.js';
import type { StudioAuthMode, StudioEnvelope, StudioRuntimeMode } from '../types.js';

export interface AiRouteContext {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly url: URL;
  readonly rawPathname: string;
  readonly pathname: string;
  readonly method: string;
  readonly runtimeMode: StudioRuntimeMode;
  readonly authMode: StudioAuthMode;
  readonly deps: RouterDeps;
  /** 预解析后的 `deps.blockPreviewAssets ?? fallbackBlockPreviewAssets`，供 Track 1D 与 2B 使用。 */
  readonly blockPreviewAssets: BlockPreviewAssetStore;
  readonly hasEncodedTraversal: (rawPathname: string) => boolean;
  readonly respondRead: (respond: () => void | Promise<void>) => Promise<void>;
  readonly respondWrite: (handle: (body: unknown) => Promise<void> | void) => Promise<void>;
  readonly sendHtml: (html: string, contentType?: string, status?: number) => void;
  readonly sendJson: (data: unknown, status?: number) => void;
  readonly notOpen: () => StudioEnvelope;
  readonly describeType: (value: unknown) => string;
}

export type AiRouteHandler = (ctx: AiRouteContext) => Promise<boolean>;
