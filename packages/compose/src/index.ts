/**
 * `@psb/compose`（L6）的公开面（docs/architecture/packages.md §5.8）。
 *
 * 只做「把项目模型编排成产物清单」与「把渲染结果回填成 manifest」；不读盘、不写盘、
 * 不渲染 HTML。写盘归 `skill-cli`，渲染归 `site-runtime`。
 *
 * 导出清单是白名单：§5.8 之外的形状一律从 `core-schema` 取，不从这里转发（D-070）。
 */

/** `site-manifest.json` 的 zod schema；唯一实现在 core-schema，这里只转发（D-070）。 */
export { SiteManifestSchema } from '@psb/core-schema';

/** 五类输入指纹的作用域（build-output.md §4.3）。 */
export type { SourceFingerprintScope } from '@psb/core-schema';

/** 产物过期判定的三段结果（build-output.md §5）。 */
export type { ArtifactFreshness } from '@psb/core-schema';

/** 采集一个语言的页面、素材与指纹骨架；不渲染、不落盘（D-073 第一阶段）。 */
export { composeSite, composeBlockPages } from './compose-site.js';

/** 从页面模块出发取素材闭包；未被引用的素材不出现（C-09）。 */
export { collectClosure } from './closure.js';

/** 把渲染结果回填进骨架 manifest，并按 schema 自检；缺页抛错（D-073 第二阶段）。 */
export { finalizeManifest } from './manifest.js';

/** 规范化序列化 manifest；唯一口径是 project-io 的 `canonicalJson`（§4.1）。 */
export { serializeManifest } from './manifest.js';

/** 比较 manifest 与当前五类指纹，给出 fresh / stale / unknown（§5）。 */
export { computeFreshness, computeBlockPageFreshness } from './freshness.js';

/** 五 scope 指纹的唯一计算实现（§4.3；ADR-0085 导出侧新鲜度复核复用）。 */
export { computeSourceFingerprints, SOURCE_FINGERPRINT_SCOPES } from './fingerprints.js';

export { resolvePageBlocks } from './resolve-blocks.js';
export { blockSnapshotDigest, createBlockSourceSnapshot } from './block-dependencies.js';
export { collectBlockReferences } from './block-references.js';
export { blockPageArtifactInputs } from './page-artifact.js';
export { createBlockPageView, finalizeBlockManifest } from './block-manifest.js';
export type { BlockPageView, BlockManifestPage } from './block-manifest.js';
export type { ResolvedFooterLinkItem } from './block-inputs.js';

export { blockHistoryViews, type BlockHistoryInputs } from './block-history.js';
