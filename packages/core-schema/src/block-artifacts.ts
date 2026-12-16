import type { Asset } from './asset.js';
import type {
  AssetArtifactFile,
  ComposedImage,
  ScopedSourceFile,
  Sha256Hex,
  SourceFingerprintScope,
} from './artifacts.js';
import type { Binding, BlockInstance, LinkTarget, Params } from './block.js';
import type { Collection } from './collection.js';
import type { Diagnostic } from './diagnostics.js';
import type { PageKind, PageV2 } from './page.js';
import type { ProjectV2 } from './project.js';
import type { BlockClickAction, BlockSurface, HeadingPresetId, LinkRole } from './theme.js';
import type { Work } from './work.js';

export interface BlockInputContract {
  readonly name: string;
  readonly type: 'collection' | 'works' | 'assets' | 'text' | 'links' | 'context';
  readonly required: boolean;
  readonly role: 'content' | 'decoration';
  readonly localizable: boolean;
  readonly expand?: 'cover' | 'members' | undefined;
  readonly fields?: readonly string[] | undefined;
  readonly richText?: boolean | undefined;
}

export interface BlockContentRequirement {
  readonly minItems?: number | undefined;
  readonly preferredItems?: number | undefined;
  readonly maxItems?: number | undefined;
  readonly crop?:
    | {
        readonly mode: 'none' | 'cover';
        readonly ratio?: string | undefined;
        readonly focus?: boolean | undefined;
      }
    | undefined;
  readonly overflow?: string | undefined;
  readonly empty?: string | undefined;
  readonly insufficient?: string | undefined;
  readonly capacityMode?: 'fixed' | 'flexible' | 'stream' | undefined;
  readonly recommendedRange?: readonly [number, number] | undefined;
  readonly allowUserLimit?: boolean | undefined;
  readonly preferredAspect?: 'any' | 'landscape' | 'portrait' | 'square' | 'wide' | undefined;
  readonly requiresExifDate?: boolean | undefined;
  readonly requiresPairedCompare?: boolean | undefined;
}

export interface BlockResourceView {
  readonly origin?: 'official' | 'project';
  readonly blockId: string;
  readonly blockVersion: string;
  readonly variantId: string;
  readonly styleFamilyId: string;
  readonly familyVersion: string;
  readonly familyDigest?: string;
  readonly digest: string;
  readonly adapterVersion: string;
  readonly admission: 'production-approved' | 'review-only';
  readonly pageKinds: readonly PageKind[];
  readonly inputs: readonly BlockInputContract[];
  readonly contentRequirements: Readonly<Record<string, BlockContentRequirement>>;
  readonly header?:
    | {
        readonly suppressesPageHeading?: boolean | undefined;
        readonly hasHeadingSlot?: boolean | undefined;
        readonly defaultPreset?: HeadingPresetId | undefined;
      }
    | undefined;
  readonly defaultClickAction?: BlockClickAction | undefined;
  readonly runtimeAssets?: readonly 'three'[] | undefined;
  readonly files: readonly ScopedSourceFile[];
  readonly resolveParams: (
    params: Params,
  ) =>
    | { readonly ok: true; readonly value: Params }
    | { readonly ok: false; readonly fields: readonly string[] };
}

export interface BlockSourceSnapshot {
  readonly project: ProjectV2;
  readonly pages: readonly PageV2[];
  readonly works: readonly Work[];
  readonly collections: readonly Collection[];
  readonly assets: readonly Asset[];
  readonly resources: readonly BlockResourceView[];
  readonly assetFiles?: Readonly<Record<string, readonly AssetArtifactFile[]>>;
  readonly toolVersion: string;
  readonly renderContractVersion: number;
  readonly exclude?: { readonly pageIds: readonly string[]; readonly workIds: readonly string[] };
}

export interface BlockEntityReference {
  readonly pageId: string;
  readonly instanceId: string;
  readonly blockId: string;
  readonly inputName: string;
  readonly kind: 'asset' | 'work' | 'collection' | 'page' | 'instance';
  readonly entityId: string;
  readonly targetPageId?: string;
}

export interface BlockDependencySet {
  readonly entries: readonly ScopedSourceFile[];
  readonly references: readonly BlockEntityReference[];
  readonly assetIds: readonly string[];
  readonly workIds: readonly string[];
  readonly collectionIds: readonly string[];
  readonly fingerprints: Readonly<Record<SourceFingerprintScope, string>>;
  readonly digest: string;
}

export interface ResolvedBlockWork {
  readonly id: string;
  readonly kind: Work['kind'];
  readonly title: string;
  readonly text: string;
  readonly customFields: Work['customFields'];
  readonly images: readonly ComposedImage[];
  readonly cover: ComposedImage | null;
  readonly href: string | null;
  /** 组照实际成员总数（仅多帧 series 附带，用于在画廊封面灯箱提示「进入 N 帧组照」）。 */
  readonly memberCount?: number;
  /** 组照内按 assetId 索引的场景补充说明（仅对 series 且展开成员投影）。 */
  readonly sceneNotes?: Readonly<Record<string, string>>;
}

export interface ResolvedBlockLink {
  readonly label: string;
  readonly target: Extract<Binding, { type: 'links' }>['entries'][number]['target'];
  readonly href: string | null;
  readonly role?: LinkRole | undefined;
}

export interface ResolvedBlockInput {
  readonly type: Binding['type'] | 'legacy';
  readonly value: unknown;
  readonly count: number;
  readonly format?: 'plain' | 'rich' | undefined;
  readonly status:
    'ready' | 'empty' | 'insufficient' | 'preferred-shortfall' | 'overflow' | 'missing';
  readonly acknowledgementDigest: string;
  readonly dependencies: BlockDependencySet;
}

export interface ResolvedBlock {
  readonly instanceId: string;
  readonly source: BlockInstance['source'];
  readonly blockId: string;
  readonly blockVersion: string;
  readonly variantId: string;
  readonly resourceDigest?: string;
  readonly familyDigest?: string;
  readonly params: Params;
  readonly inputs: Readonly<Record<string, ResolvedBlockInput>>;
  readonly surface?: BlockSurface | undefined;
  readonly clickAction?: BlockClickAction | undefined;
  readonly blockLink?: { readonly target: LinkTarget; readonly href: string | null } | undefined;
  readonly state: 'ready' | 'neutral-empty' | 'neutral-insufficient' | 'blocked';
  readonly dependencies: BlockDependencySet;
  readonly inputDigest: string;
  readonly diagnostics: readonly Diagnostic[];
}

export interface ResolvedPageBlocks {
  readonly pageId: string;
  readonly locale: string;
  readonly snapshotDigest: string;
  readonly blocks: readonly ResolvedBlock[];
  readonly dependencies: BlockDependencySet;
  readonly diagnostics: readonly Diagnostic[];
  readonly contentReady: boolean;
  readonly publishable: boolean;
}

export interface ResolveBlockOptions {
  readonly locale: string;
  readonly currentWorkId?: string;
  readonly purpose?: 'production' | 'review';
  readonly sha256Hex: Sha256Hex;
}
