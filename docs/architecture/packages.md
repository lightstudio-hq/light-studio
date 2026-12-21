---
title: 13 个包的接口与依赖
summary: 13 个包各自拥有什么、不拥有什么、导出什么符号、依赖谁，以及包边界的允许/禁止边与契约测试点（G-07）；第 13 包 i18n 由 ADR-0004 恢复
status: frozen
updated: 2026-12-08
sources:
  - docs/ARCHITECTURE.md
  - docs/ROADMAP.md
  - docs/specs/data-model.md
  - docs/specs/project-layout.md
  - docs/specs/build-output.md
  - docs/specs/diagnostics.md
  - docs/specs/checks.md
  - docs/specs/template-contract.md
  - docs/specs/skill-commands.md
  - docs/adr/0001-diagnostic-code-set-and-template-segment.md
  - docs/adr/0002-release-blocking-scope-assets-and-template-sandbox.md
  - docs/adr/0003-lock-record-optional-fields.md
  - docs/adr/0004-restore-i18n-package.md
  - docs/adr/0095-stage4-data-model-and-bindings.md
  - docs/adr/0096-render-contract-v4-and-site-chrome.md
---

> **本文回答什么**：谁导出什么、谁依赖谁、哪些边被机器禁止。不回答「功能怎么做」——那是 PRD 与 `docs/specs/` 的事。
> **本文不管什么**：字段与不变量（`data-model.md`）、目录落位（`project-layout.md`）、产物结构（`build-output.md`）、54 条 code 逐条语义（`diagnostics.md`）、12 条规则判定条件（`checks.md`）、模板契约条款（`template-contract.md`）、命令面与退出码表（`skill-commands.md`）。**重述即分叉**，本文只引用编号。
> **依据**：`ARCHITECTURE.md` §7（仓库结构）、§7.1（包边界门禁）、§11（运行时架构），D-012 / D-013 / D-014 / D-024 / D-026 / D-027。

## 1. 包清单与命名对照


13 个包名以 ADR-0004 定稿为准（原任务给定 12 个，`i18n` 由 ADR-0004 补为第 13 个；不增不减）。**职责边界一律以 `ARCHITECTURE.md` §7 为准**；§7 之后冻结的六份规格已出现落地路径的，按实际路径对齐。三种来源不一致处全部登记在 §9，不在此处自行裁定。

| # | 本文包名 | `ARCHITECTURE.md` §7 叫法 | 冻结规格里的实际路径 | 差异性质 |
| --- | --- | --- | --- | --- |
| 1 | `core-schema` | `core-schema` | `packages/core-schema/{primitives,diagnostics,address-reserved}.ts` | 一致 |
| 2 | `project-io` | `project-io` | `packages/project-io/src/canonical.ts`（`build-output.md` §4.1 / §14.3） | 一致 |
| 3 | `media` | `media` | `packages/media`（`build-output.md` §2 / §4.2） | 一致 |
| 4 | `git-service` | `git-service` | `packages/git-service`（`project-layout.md` 下游声明） | 一致 |
| 5 | `validation` | `validation` | 无直接引用；按 §7「分级检查规则引擎」 | 切分已定（P-Q03） |
| 6 | `compose` | `compose` | `packages/compose`（`build-output.md` 下游、`template-contract.md` §6.3） | 一致 |
| 7 | `site-runtime` | 原在 `apps/site-runtime`（§7 树） | `apps/site-runtime`（`build-output.md` §2、`template-contract.md` §3.2） | **库/壳错位**（P-Q01 已定） |
| 8 | `templates` | 原为 `templates/`（数据，D-024） | `templates/<preset>/`（`checks.md` CHK-10） | **数据/包错位**（P-Q01 已定） |
| 9 | `ui-tokens` | `design-tokens` | `packages/ui-tokens/src/tokens.css`（`template-contract.md` §7.1） | 已改名，规格按新名写 |
| 10 | `ui-kit` | `ui-primitives` + `ui-workbench` | 无直接引用 | 两包合一 |
| 11 | `checks` | 无（§7 只有 `validation`） | `packages/checks/src/codes.generated.ts`；「一条规则一个纯函数」 | 拆自 `validation`（P-Q03 已定） |
| 12 | `skill-cli` | `skill-cli` | `packages/skill-cli`（`build-output.md`、`checks.md`、`skill-commands.md`） | 一致 |
| 13 | `i18n` | 原清单无此包（§6.5 已定语言切换与文案目录同源） | `packages/i18n/codes/<locale>/`（`diagnostics.md` §6 头注与 §9 门禁 3、`build-output.md` §3、`template-contract.md` §9） | 恢复为第 13 包（ADR-0004） |

**已消解的差异**（不必再讨论）：§7 的 `address` 包并入 `core-schema`（P-Q05 已定）——`diagnostics.md` §10 的 D-Q05 已把保留字清单写进 `packages/core-schema/src/address-reserved.ts`，`data-model.md` §4 已把字素计数单点放进 `core-schema`。地址池是「schema 级约束 + 纯函数」，不是需要独立进程边界的领域服务。

**已消解的差异**（ADR-0004）：`packages/i18n` 在六份冻结规格里被引用 5 处（`diagnostics.md` §9 门禁 3 与 §6 头注、`build-output.md` §3 的 `warnings`、`template-contract.md` §9、`ARCHITECTURE.md` §6.5），原不在包清单内。ADR-0004 把它恢复为第 13 个包，D-014 的包计数由 12 改 13，其余三条（平铺、不加壳包、超过 15 个包或出现第二个消费方才分组）不变。接口见 §5.13。

## 2. 全局约定（先立规则，再谈包）

| # | 约定 | 为什么 |
| --- | --- | --- |
| G1 | `Diagnostic` / `Severity` / `DiagnosticTarget` / `Conclusion` **四个**形状定义在 `core-schema`，任何包不得另立一份；**`Result<T>` 不共享**，各包自带同形别名（D-051） | 内核统一返回 `Result<T>` 是 §11.5 的要求，但「失败容器」的形状不该由 L0 规定——规定死了，将来想换成分类型错误就得动 13 个包。诊断本身必须共享，否则 `ok:false` 的诊断会在包边界被丢掉 |
| G2 | 每份冻结规格对应**唯一**一个 zod 源：`data-model.md` → `core-schema`；`template-contract.md` §4 → `templates`；`build-output.md` §3 → `compose` | 「单一事实源」指单一，不是集中；三个格式互不重叠，各自可生成 TS 类型与 JSON Schema |
| G3 | 内核**不产出面向用户的句子**，只产出 `{ code, severity, params, target }`（§6.2 / §11.5） | 换语言不改规则；Skill 拿到的是稳定 code |
| G4 | 写盘只有一个出口，见下表 | 两个包同时写同一文件，故障只在用户机器上复现 |
| G5 | 只有 `apps/*` 与 `skill-cli` 可依赖 `process.argv/exit/stdout`，且 13 包一律纯 ESM（`"type": "module"`，不做 CJS 双出口） | 「删掉界面层仍能跑全链路」的前提是内核不自己决定退出；双出口会让 `exports` 白名单多出第二条路径 |

**写盘唯一出口**（G4 的展开）：

| 目标 | 唯一写者 | 其他人怎么改 |
| --- | --- | --- |
| `project.json`、`content/**`、`.drafts/**`、`.lock`、`.txn/**` | `project-io` | 调函数，不碰 `fs` |
| `assets/originals/**`、`assets/public/**` | `media` | 只读 `AssetArtifact` |
| `.git/**` | `git-service` | 只能经 `commit` / `restoreProtection` |
| `dist/**`、`dist/.preview/**` | `skill-cli`（`build` / `publish`） | `compose` 只产出 manifest **对象**，`site-runtime` 只产出 html **字符串** |

> `build-output.md` §2 的「谁写」列写的是**内容产生者**（manifest 由 `compose` 产生、`publish-record.json` 由 `publish` 产生），与本节不冲突：产生者决定字节，`skill-cli` 决定落盘时机与原子替换。

## 3. 依赖方向

```text
apps/studio ──────────────────────────────┐
apps/site-runtime ────────────────┐        │
ui-kit ──> ui-tokens              │        │
                                  ▼        ▼
skill-cli ──> site-runtime ──> compose ──> validation ──> checks ──> templates
                    │              │            │                       │
                    ▼              ▼            ▼                       ▼
              core-schema <── project-io <── media            ui-tokens（叶子）
                    ▲              ▲
                    └── git-service┘
```

`i18n` 只有一条内部依赖，方向在 `core-schema` 之上、其余包之下，单独画出（ADR-0004）：

```text
i18n ──> core-schema
validation / checks / compose / site-runtime / skill-cli / ui-kit / apps/studio ──> i18n
```

| 层 | 包 | 允许依赖的下层 |
| --- | --- | --- |
| L0 | `core-schema`、`ui-tokens` | 无（`core-schema` 只许 zod；`ui-tokens` 零依赖） |
| L0+ | `i18n` | L0（`core-schema`）；**只此一条**，纯数据 + 插值、零 I/O、零第三方依赖 |
| L1 | `media` | L0 |
| L2 | `project-io`、`git-service` | 仅 L0（`project-io` **不依赖** `media`，见 F9；`git-service` 同样只到 L0） |
| L3 | `templates` | L0（含 `ui-tokens`，令牌名是模板契约的一部分） |
| L4 | `checks` | L0、L3 |
| L5 | `validation` | L0（含 L0+ `i18n`）、L2（只读）、L3、L4 |
| L6 | `compose` | L0（含 L0+ `i18n`）、L1（`media`，只取元数据与派生计划）、L2、L3 |
| L7 | `site-runtime` | L0（含 L0+ `i18n`）、L3、L6（只用模型类型） |
| L8 | `skill-cli` | L0–L7 |
| L9 | `ui-kit` | 仅 `ui-tokens`；**不进入 L1–L8** |
| — | `apps/studio` / `apps/site-runtime` | 前者 L0–L9、后者 L0/L3/L7；两者互不 import（F2），也都不被 `packages/*` 引用（F1） |
| — | `apps/desktop` | Electron 主进程 + preload（`@psb/desktop`，不发布）；**不 import 任何包**。开发期 spawn `apps/studio/scripts/serve.mjs` + Vite；生产期起 `resources/kernel/server.mjs` 并由内核同源提供 `resources/ui`（ADR-0028 / ADR-0029）。构建脚本 `build:ui` / `build:kernel` / `package` / `package:dir` / `smoke:packaged`，产物在 `release/`（win-unpacked + NSIS + portable，不入库）；`electron@44.9.0`、`electron-builder@26.15.3`、`esbuild@0.28.2` 都只在构建期 |

`i18n` 的消费方封闭为 7 处：`validation` / `checks` / `compose` / `site-runtime` / `skill-cli` / `ui-kit` / `apps/studio`（ADR-0004 的被依赖名单；这是**允许集合**而非必须集合——`ui-kit` 目前只依赖 `ui-tokens`，`DiagnosisView.message` 由调用方给字符串，见 §5.11）。其他包要加这条边，先改 ADR-0004，不在实现里临时 import。

**禁止边**（§7.1 的四条 + 本文追加五条）：

| # | 禁止 | 违反后果 |
| --- | --- | --- |
| F1 | `packages/*` import `apps/*` | 包变成不可独立测试的宿主附庸，「删掉界面层仍能跑全链路」当场失效 |
| F2 | `apps/site-runtime` ↔ `apps/studio` 双向 | 访客站要装工作台依赖；两个 app 的发布节奏被绑死 |
| F3 | `ui-kit` / `ui-tokens` import 业务包（`compose` / `project-io` / `validation` / `checks` / `templates` / `media` / `git-service` / `site-runtime`） | 改外观要重跑内核测试；设计系统变成业务耦合体 |
| F4 | `core-schema` 除 `zod` 外任何运行时依赖，或依赖任何内部包 | 全仓最底层被污染，所有包被迫跟着升级 |
| F5 | 下层 import 上层（逆 §3 分层表） | 循环依赖的第一步；`import type` 也算边 |
| F6 | `checks` import `validation` | 判定器认识引擎后，规则就无法在 Studio、运行时、测试三处各自单独跑 |
| F7 | `compose` import `site-runtime` / `validation`；`media`、`project-io` import `compose` | 取材与渲染、取材与检查必须能分别替换 |
| F8 | 用 `import type` + `as unknown as` 造出「声明无依赖、运行时靠注入」的假边界 | 门禁看不见的边比没有门禁更危险 |
| F9 | `project-io` import `media`（含 `import type`），或自己再实现一份哈希 | P-Q04：哈希原语只有 `media` 一份（`sha256File`）。`project-io` 需要摘要时由**调用方**把已算好的 `sha256` 传进来；两边各算一份必在换行归一与分块策略上分叉，也会把实现顺序倒回 `media → project-io` |

**门禁实现**：`dependency-cruiser@18.6.0`（D-028）写 `packages/.dependency-cruiser.js`，规则与 F1–F9 一一对应，违规信息里引用编号（如 `F5: site-runtime 不得被 compose 依赖`），并开 `tsPreCompilationDeps: true`。`exports` 白名单（§4）是并行的第二道门，两层都要，缺一层都会退化。

**门禁覆盖的是「边」，不是「写法」**（D-053）：F8 只能看见「`import type` 指向一个未声明的内部包」这一形态，读不到源码里的 `as unknown as` 字样——包若已声明依赖再靠断言伪造注入，结构规则不会响。同样，裸包名解析不到时 dependency-cruiser 把 `dependencyTypes` 记成 `unknown`，方向规则一并失效，此时由「内部包必须声明依赖」兜底。因此跨包引用**只认包名 + `exports` 白名单**，禁止相对路径跨包（D-049）；同包内部允许相对导入。

## 4. `exports` 白名单与 `src/index.ts` 约定

每个包只暴露一个入口，深层路径**物理不可达**：

```json
{
  "name": "@psb-placeholder/core-schema",
  "version": "0.0.0",
  "type": "module",
  "exports": {
    ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" },
    "./package.json": "./package.json"
  },
  "files": ["dist"],
  "sideEffects": false,
  "dependencies": { "zod": "catalog:" }
}
```

| # | 规则 | 反例 |
| --- | --- | --- |
| E1 | 只写 `.` 与 `./package.json` 两个键；不写 `"./*"` / `"./dist/*"` / `"./src/*"`，也不写顶层 `main` / `module` / `types`（与 `exports` 冲突且顺序敏感） | `"./*": "./dist/*.js"` 让白名单退化成目录，第一层门禁全废 |
| E2 | 唯一资源例外：`ui-tokens` 追加 `"./tokens.css": "./src/tokens.css"`——CSS 无法经 TS barrel 导出，且 `template-contract.md` §7.1 要求模板直接消费该文件。**例外须登记在本文** | 临时加子路径不记账，下次没人知道哪些是违规 |

W16 的独立能力子路径另按 ADR-0066 / D-212 与 ADR-0071 / D-219 登记 templates 的 block-adapter、block-review，
source/types/import 均精确指向对应模块；两者均不进入根 barrel 或生产加载链。
| E3 | `files` 只有 `dist`（`ui-tokens` 另加 `src/tokens.css`），`src/**` 永不出现；`sideEffects: false`，只有 `ui-kit` / `ui-tokens` 写成 `["*.css"]` | `files: ["src"]` 让源码成为事实上的第二入口；全包声明 `false` 会让 CSS 导入被摇掉 |
| E4 | 内部引用一律 `"@psb-placeholder/x": "workspace:*"`，版本由 changesets `fixed` 组统一（D-026） | 手写 `^0.1.0` 会造成包内版本与发版策略打架 |

`src/index.ts` 的六条约定：

| # | 约定 | 反例 |
| --- | --- | --- |
| I1 | 只做**显式点名**导出，一行一个符号，按「类型 → 函数 → 常量」分组 | `export * from './internal/graph'` 把内部图结构泄漏成公共 API |
| I2 | 类型导出必须写 `export type`（`verbatimModuleSyntax: true`） | `export { Diagnostic }` 留下运行时空绑定，打包器可能整块摇掉 |
| I3 | 无默认导出；唯一例外是 `skill-cli` 的 `bin` 入口文件（不是 `index.ts`） | `export default` 让公共面快照测试无法只比具名符号 |
| I4 | 每个导出上方一行注释指向契约条款（`/** 见 data-model.md I-05 */`） | 半年后没人知道 `graphemeCount` 为什么在 schema 包里 |
| I5 | 不从 `index.ts` 导出带 `node:` 实现细节的对象（`fs` handle、子进程、`sharp` 实例） | 导出 `Sharp` 实例类型，等于把 native 模块带进前端 bundle |
| I6 | 每个包有 `tests/public-surface.test.ts`，断言导出集合等于 `public-surface.snap.json` | 只靠 review 发现「顺手多导出一个内部函数」 |

## 5. 13 个包

每包五格：一句话 / 拥有 / 不拥有 / 依赖 / 导出。签名只给形状，不给实现。

### 5.1 `core-schema`

**一句话**：全仓唯一的契约形状源——zod schema、TS 类型、54 条诊断 code 常量、地址约束与不变量纯函数。
**拥有**：六类实体的 zod 与 `z.infer` 类型；`Diagnostic` / `Severity` / `DiagnosticTarget` / `Conclusion` 四个横切形状与 `DiagnosticCode` / `DiagnosticCodeSpec` / `DiagnosticCategory`；`DIAGNOSTIC_CODES`（54 条 spec 行；ADR-0067 后）；`LockInfo` / `LockMode`；保留字清单 `RESERVED_ADDRESSES` 与 `ADDRESS_MAX_LENGTH`；`graphemeCount` 与 `checkAddressFormat` 纯函数；`schemaVersion` 比较。
**不拥有**：任何 I/O；任何判定逻辑（`checks`）；任何文案（ADR-0004 恢复的 `i18n`，见 §5.13）；地址唯一性判定（`project-io` 落盘时校验、规则在 `checks`）；`Result<T>` 的具体形状（D-051：各包自带同形别名，本包不导出）。
**依赖**：内部 无。第三方仅 `zod@4.6.7`——同一份定义要出 Studio 表单校验、运行时校验、给 agent 的 JSON Schema，换 zod 等于换三处契约。

**S6 写入与预览增补（ADR-0075～0077 / D-224～D-226）**：skill-cli 根面公开 validateBlockPageDraft，消费候选 PageV2 与显式生产根并复用 S4；转出 validateParamsValue / computeManifestDigest 供声明与配方校验。KernelDeps 增加生产根和可选预览挂载点；后者只改变预览渲染快照，不改源项目/生产构建。compose 的 BlockPageView 可含 hreflangBasePath，供同一 site-runtime 生成挂载点内语言链接。templates 根面公开已有 validateParamsValue，不复制参数 schema。

```ts
export type Severity = 'error' | 'warning' | 'info';
export interface Diagnostic { code: DiagnosticCode; severity: Severity; params: Record<string, string | number | string[] | boolean>; target: DiagnosticTarget; evidence?: { path: string; range?: [number, number] }; }
// Conclusion 类型在本包导出，但**字段不在此重述**：以 docs/specs/checks.md §5 为唯一权威（ADR-0001 / D-061）
export const WorkSchema: z.ZodType<Work>;  // Page / Asset / Collection / Project / Module / Frame / Localized 同构
export type PageKind = 'home' | 'about' | 'gallery' | 'detail-preset' | 'custom';
export const DIAGNOSTIC_CODES: readonly DiagnosticCodeSpec[];  // 54 条 spec 行（ADR-0067 后）；DiagnosticCode 是由它派生的联合（diagnostics.md §6）
export const RESERVED_ADDRESSES: readonly string[];            // 12 个路由词（D-054 / D-059，清单见 D-054）；ADDRESS_MAX_LENGTH = 60
export interface LockInfo { pid: number; host: string; startedAt: string; appVersion: string; mode?: 'process' | 'session'; sessionId?: string; task?: string; }  // 形状在这里，读写协议在 project-io（D-052、ADR-0003）
export function graphemeCount(text: string): number;              // Intl.Segmenter，data-model.md §4
export function checkAddressFormat(slug: string): boolean;         // 只判长度（60 显示字符）与字符集；父前缀与唯一性在 checks（D-050、D-061）
```

**Stage 4 增补（ADR-0095 / D-286～D-288）**：新增 `theme.ts` 并从根出口重导出全站主题与表面常量、Schema 及对应类型（`SITE_PALETTE_IDS` / `SitePaletteIdSchema` / `SitePaletteId`、`SITE_FONT_PAIR_IDS` / `SiteFontPairIdSchema` / `SiteFontPairId`、`SITE_RADIUS_TIER_IDS` / `SiteRadiusTierIdSchema` / `SiteRadiusTierId`、`SITE_BUTTON_KIT_IDS` / `SiteButtonKitIdSchema` / `SiteButtonKitId`、`SITE_SCALE_PRESET_IDS` / `SiteScalePresetIdSchema` / `SiteScalePresetId`、`HEADING_GROUP_IDS` / `HeadingGroupIdSchema` / `HeadingGroupId`、`HEADING_PRESET_IDS` / `HeadingPresetIdSchema` / `HeadingPresetId`、`SURFACE_TONE_IDS` / `SurfaceToneIdSchema` / `SurfaceToneId`、`SURFACE_SPACING_IDS` / `SurfaceSpacingIdSchema` / `SurfaceSpacingId`、`SURFACE_WIDTH_IDS` / `SurfaceWidthIdSchema` / `SurfaceWidthId`、`SURFACE_SEAM_IDS` / `SurfaceSeamIdSchema` / `SurfaceSeamId`、`SCROLL_TRANSITION_IDS` / `ScrollTransitionIdSchema` / `ScrollTransitionId`、`BLOCK_CLICK_ACTIONS` / `BlockClickActionSchema` / `BlockClickAction`、`LINK_ROLES` / `LinkRoleSchema` / `LinkRole`、`PAGE_HEADING_MODES` / `PageHeadingModeSchema` / `PageHeadingMode`、`SiteThemeSchema` / `SiteTheme`、`BlockSurfaceSchema` / `BlockSurface`）；同步从 `block.ts` 导出 `COLLECTION_SORT_MODES`、`CollectionSortBySchema`、`CollectionSortBy`、`BindingItemOverrideSchema`、`BindingItemOverride`，并扩展 `AssetSchema`（`locationName`）、`SiteV2Schema`（`theme`）、`PageLayoutSchema`（`pageHeading`）、`BindingSchema`、`BlockInstance`（`surface` / `clickAction` / `blockLink`）、`ComposedImage` / `BlockResourceView` / `ResolvedBlock` 及 `SiteManifestV2Schema`（`renderContractVersion: 3 | 4`）。仍保持除 `zod` 外零运行时依赖（F4）。

### 5.2 `project-io`

**一句话**：用户项目目录的唯一读写口——落位、原子写、多文件事务、项目锁、schemaVersion 迁移、指纹两函数（哈希原语不在本包）。
**拥有**：`project.json` / `content/**` / `.drafts/**` 读写；Markdown **YAML frontmatter** 的解析/序列化（`readFrontMatter` / `readFrontMatterBody` / `writeFrontMatter`，`project-layout.md` §4；解析器用 `yaml@2.9.1`，不自造子集——ADR-0019 / D-093）；`canonicalJson` / `scopeDigest` 两个**唯一实现**（P-Q04：`sha256File` 归 `media`）；路径安全判定；`.lock` 与 `.txn/<id>.json` **协议**（含 ADR-0003 的 `mode` / `sessionId` / `task` 三个可选字段；`LockInfo` 的**形状**在 `core-schema`，本包 re-export，D-052）；迁移器注册表；草稿保留期（D-035）；写入门禁判定函数 `resolveWritePermission` 的唯一实现（skill-commands.md §3.5）。
**不拥有**：Git（`git-service`）；图片二进制与哈希计算（`media`；本包只接收调用方传入的 `sha256`）；地址唯一性的**判定**（只提供 `addresses` 读写，判定在 `checks`）；任何检查规则；诊断文案（`i18n`）。
**依赖**：内部只有 `core-schema`——**不依赖** `media`（F9），需要摘要时由调用方把已算好的 `sha256` 传进来，本包不落任何哈希实现。第三方只有 `yaml@2.9.1`（`toolchain.md` §4.2 分配：frontmatter 的解析/序列化；手写 YAML 子集会在引号、多行折叠上分叉）；锁与事务**不引库**——那是产品语义（§11.4），交给 `proper-lockfile` 之类等于把「锁过期怎么办」变成别人的默认值。

```ts
export function openProject(root: string, opts: { readOnly?: boolean }): Promise<Result<ProjectStore>>;
export function canonicalJson(value: unknown): string;                             // build-output.md §4.1
export function scopeDigest(entries: { path: string; sha256: string }[], sha256Hex: (bytes: Uint8Array) => string): string;  // build-output.md §4.3；entries 的 sha256 与哈希原语都由调用方传入（ADR-0008）
export function assertSafeRelPath(p: string): Result<string>;
export function readFrontMatter(text: string): unknown;            // project-layout.md §4：`---` 包住的 YAML；读不出来回 null（D-093）
export function readFrontMatterBody(text: string): string;         // frontmatter 之后的正文
export function writeFrontMatter(data: unknown, body: string): string;  // `---\n<YAML>\n---\n\n<正文>`
export function withProjectLock<T>(root: string, context: LockContext, fn: () => Promise<T>): Promise<Result<T>>;  // context 提供 appVersion 与 ADR-0003 的三个可选字段（ADR-0008）
export function readLockInfo(root: string): Promise<Result<LockInfo | null>>;
export type { LockInfo, LockMode } from '@psb/core-schema';  // 形状唯一来源在 core-schema（D-052）；四必填 + 三可选的语义见 ADR-0003
export interface WritePermission { writable: boolean; blockedBy: 'none' | 'lock' | 'version'; lock: LockInfo | null; }
export function resolveWritePermission(root: string, sessionId: string): Promise<Result<WritePermission>>;  // skill-commands.md §3.5 唯一判定实现
export type TxPlan = { write?: { path: string; bytes: Uint8Array }[]; delete?: string[] };
export function withTransaction<T>(root: string, plan: TxPlan, fn: () => Promise<T>): Promise<Result<T>>;
export function findPendingTransaction(root: string): Promise<Result<TxPlan | null>>;  // 只报告，不重放
export function applyMigrations(manifest: unknown, target: string): Result<Project>;
export function pruneDrafts(root: string, policy: 14 | 30 | 'never', now: Date): Promise<Result<number>>;
```

### 5.3 `media`

**一句话**：素材身份与派生——sha256 指纹、EXIF、4 档响应式变体、worker 池抽象。
**拥有**：`assets/originals/**` 与 `assets/public/**` 的落位与内容寻址命名；**哈希原语唯一实现**（`sha256Hex` / `sha256File`，P-Q04；`project-io` 不得再留第二份，见 F9）；image 元数据（宽高/方向/EXIF 摘要）；变体生成；worker 池（`worker_threads` / `utilityProcess` 双实现）；双档哈希的粗筛（`size`+`mtime`，C-Q04）。
**不拥有**：`assets.json` 的写入（`project-io`）；「哪些图该发布」（`compose` 的引用闭包）；进度 UI（只发 `{ taskId, phase, done, total }`）。
**依赖**：内部 `core-schema`。第三方 `sharp`（唯一能出 AVIF/WebP 且带 libvips prebuilt）、`exifr`（纯 JS、只读 EXIF）。不引 `jimp`（无 AVIF）与 `gm`（要求系统装 GraphicsMagick，与 C-01 离线可用冲突）。

```ts
export function sha256Hex(bytes: Uint8Array): string;                              // 哈希原语唯一实现（P-Q04）
export function sha256File(absPath: string): Promise<string>;                      // build-output.md §4.2；本包唯一
export function readImageMeta(absPath: string): Promise<Result<ImageMeta>>;   // 含 width/height/format/orientation/exif
export const VARIANT_WIDTHS: readonly [480, 960, 1440, 2160];
export const DEFAULT_MAX_WIDTH: 2560;
export function planVariants(meta: ImageMeta, preset: { maxWidth?: number; legacyJpeg?: boolean }): VariantPlan;
export function assetFileName(sha256: string, width: number, format: 'avif' | 'webp' | 'jpeg'): string;  // `<sha12>-<w>.<ext>`
export interface MediaWorkerPool { run<T>(job: MediaJob, signal?: AbortSignal): Promise<Result<T>>; drain(): Promise<void>; }
export function createWorkerPool(opts: { concurrency?: number }): MediaWorkerPool;   // 默认 min(4, cores-1)
export function renderVariants(input: { absPath: string; sha256: string }, plan: VariantPlan, pool: MediaWorkerPool): Promise<Result<AssetArtifact>>;
```

### 5.4 `git-service`

**一句话**：「保存 = 一次 commit」的唯一实现——历史、保护现场、Git 子进程串行队列。
**拥有**：系统 git 调用与输出留档；`index.lock` 冲突的唯一串行化入口（§11.4）；commit / log / restoreProtection；git 不可用时的降级判定；把 git 失败映射成 `repo.*` 诊断。
**不拥有**：决定「什么时候该 commit」（`validation` 给结论、`skill-cli` 编排）；写任何项目文件；远端推送（首版不做）。
**依赖**：内部 `core-schema`（只要 `Result` 与 code 类型）。第三方 `execa`（要退出码与 stderr 原文，手卷 `child_process` 容易丢输出）；`isomorphic-git` 仅作懒加载兜底、进 `optionalDependencies`，未装时返回 `Result.ok=false` 而非启动失败。

```ts
export function probeGit(env?: NodeJS.ProcessEnv): Promise<Result<{ version: string; path: string }>>;
export interface GitService {
  status(): Promise<Result<GitStatus>>;
  commit(input: { message: string; paths?: string[] }): Promise<Result<{ id: string; summary: string }>>;
  log(input?: { limit?: number }): Promise<Result<CommitEntry[]>>;
  restoreProtection(input: { reason: string }): Promise<Result<{ id: string }>>;
}
export function createGitService(root: string, opts: { queue?: GitQueue }): GitService;  // 队列内部串行，见 §11.4
```

### 5.5 `templates`

S4 公开面按 ADR-0070 / D-218 增补 `blockResourceView`：从已有 BlockBundle 生成只读契约投影，
复用参数校验并保留 quarantine；不新增依赖，不加载用户内容，不执行脚本。

**W16 S2 增补（ADR-0062 / D-207、D-208）**：板块资源契约 v3 的读取面——`ResourceSource` 接口（`readFile`/`statFile`/`listDir`/`realpath`/`rootPath`，全部相对族根 POSIX 路径）、`FamilyManifestSchema` / `BlockManifestSchema`、`loadStyleFamily` / `loadBlock(resourceSource, ref)` / `createBlockRegistry` / `listBlocks` / `listCompositions` / `planFamilySnapshotInstall`（**纯写入计划**：只返回确定性文件清单与摘要，不写盘；实际安装接线与项目锁归有授权的后续调用方）、`computeManifestDigest` / `computeFileSha256`、版本常量与相关类型。三条 source 级 `block.*` 诊断随之登记（`diagnostics.md` §6.11，总数 50→53）。资源的磁盘位置由 `apps/site-runtime` 宿主装配为 source 传入（结构同构，app 不为此新增包依赖）；`packages/*` 不读 apps 目录、不引入反向依赖。旧 `list/load/swap` 保留 legacy 语义。

**W16 S3 增补（ADR-0066～0068 / D-212～D-214）**：新增独立 `@psb/templates/block-adapter` 子路径及 `adaptBlock(bundle, options): Result<AdaptedBlockBundle>`，只消费内存束并用 AST 收窄 CSS selector/value、HTML/SVG ID 与引用；失败复用 `block.adaptation_unsupported`（D-213）作为既有 `Result` 的结构化诊断。适配器不进入根 barrel、生产 loader、checks 或 validation；review-only 文件读取仅在测试辅助层，生产注册与 `quarantined` 状态不变。新增子路径不改变现有根导出的 §5.5 白名单。

**W16 S4 审查入口（ADR-0071 / D-219）**：独立 `@psb/templates/block-review` 导出
`BlockReviewDeclarationSchema`、`reviewBlockResourceView(bundle, declaration, evidence)`，及类型
`BlockReviewDeclaration`、`BlockReviewEvidence`、`BlockReviewMarker`。返回既有 Result，成功值为
`{resource: BlockResourceView, markers: readonly BlockReviewMarker[]}`；字段和数量声明直接复用 BlockManifestSchema。
模块只消费内存，不读 apps、不渲染、不执行、不注册生产；根导出白名单不变。

**W16 S6 生产目录读取（ADR-0073 / D-222、ADR-0074 / D-223）**：根门面导出
`loadProductionFamilyCatalog(source)`，只返回经批准族/板块与有效组合；Studio 通过 `skill-cli`
复用该装配器，不复制生产准入或摘要复核。

**W16 S7 P5 派生层（ADR-0080 / D-230）**：独立 `@psb/templates/block-derivation` 子路径导出
`substituteSystemFonts` / `replaceIconGlyphs` / `deriveSystemFontAssets`、常量
`DERIVATION_VERSION` / `SYSTEM_SANS_STACK` / `SYSTEM_MONO_STACK` /
`UNSUBSTITUTED_FONT_FAMILIES`，及几何表再导出 `ICON_GEOMETRY` / `KNOWN_ICON_TOKENS` /
`renderIconSvg`。只消费内存字符串（已适配块的 html/css），输出系统字体栈与本地 SVG 图标
派生；失败用独立 `DerivationFailure` 结构（不冒充产品诊断表 code），未知图标 token 整体
失败。不进根 barrel、不接生产 loader/registry/checks；`adaptBlock` / `localizeFonts` 默认
行为零变化。物化产物在 `apps/site-runtime/review-assets/`，不在 §5.5 白名单与生产闭包内。

**一句话**：模板声明格式的唯一 zod 源 + 加载与加载时校验（14 条）+ 预设解析 + 换版式兼容判定。
**拥有**：`template.json` schema；10 个插槽的封闭集；`template-contract.md` §11 的 14 条校验（**与 CHK-10 共用同一实现**）；T-Q02 的用户目录覆盖解析；T-Q05 的三条切换前检查；T-Q10 的 digest 文件白名单；CSS 静态扫描（颜色字面量、`!important`、裸 px、断点）。
**不拥有**：模板的视觉内容（那是 `templates/` 数据）；把模块塞进插槽（`site-runtime`）；模块字段本身（`data-model.md` §6.3）；发布阻塞判定（`validation`）。
**依赖**：内部 `core-schema`（`PageKind`、`Diagnostic`）、`ui-tokens`（令牌名全集与断点常量）。第三方 `postcss`（只 parse、不装插件）——正则扫 CSS 会在 `@media` 嵌套与注释上误判，误判在用户侧表现为「模板莫名其妙不可用」；`zod@4.6.7`——公开面导出 `TemplateManifestSchema: z.ZodType`，类型签名里就带着 `z`（D-065，与 `core-schema` 同一精确版本，不新增第三方库）。

```ts
export const TemplateManifestSchema: z.ZodType<TemplateManifest>;
export const SLOT_NAMES: readonly SlotName[];   // 10 个：site.header / site.nav / page.hero / page.body / page.aside / page.footer / detail.meta / detail.gallery / list.item / list.empty
export interface TemplateBundle { dir: string; manifest: TemplateManifest; styles: { path: string; text: string }[]; assets: string[]; rendererScript?: string; }
export function loadTemplate(dir: string, ctx: { renderContractVersion: number }): Promise<Result<TemplateBundle>>;  // §11 顺序短路
export function resolveTemplate(input: { preset: string; userTemplatesDir: string; renderContractVersion: number; builtinTemplatesDir?: string }): Promise<Result<{ bundle: TemplateBundle; overridesBuiltin: boolean }>>;  // §3.3；根由 app 装配传入（D-064）
export function listTemplates(input: { builtinTemplatesDir?: string; userTemplatesDir: string; renderContractVersion: number }): Promise<readonly TemplateListing[]>;  // ADR-0031 / D-163：合并内置与项目模板，同 id 项目优先，无效跳过
export function loadProductionFamilyCatalog(source: ResourceSource): Promise<Result<ProductionFamilyCatalog | null>>;  // ADR-0073/0074：仅已批准生产目录
export function collectPresetFiles(bundle: TemplateBundle): { path: string; bytes: Uint8Array }[];  // T-Q10 白名单，交给 compose 算 digest
export function checkSwapCompatibility(current: TemplateBundle, next: TemplateBundle, used: { kinds: PageKind[]; moduleTypes: ModuleType[] }): Result<void>;
export function scanStyles(bundle: TemplateBundle): Result<StyleFindings>;   // TC-01 / TC-03 / TC-08 / §7.2
```

**两处装配约定**（D-064 / D-066，P2 收口时补齐）：

- **内置预设根从哪来**：预设数据在 `apps/site-runtime/templates/`（`template-contract.md` §3.2），根目录由 `apps/site-runtime` 装配时作为 `builtinTemplatesDir` 传入；包内不硬编码 app 目录布局，不传即只查用户目录（`overridesBuiltin` 只在内置目录确实存在时才可能为 `true`）。
- **warning 从哪里取**：`template-contract.md` §11 的 warning 级发现（第 8、11～13 条）**不走 `Result`**——`loadTemplate` 失败时把它们与 error 一起放进 `diagnostics`，成功时不返回；成功路径要拿 warning 就调 `scanStyles(bundle)`。`Result` 维持 D-051 的两态，不加第三态。

**W16 S5 运行时入口（ADR-0072 / D-220、D-221）**：独立 `@psb/templates/block-render` 导出 `prepareBlockMarkup` 与受控文本转义，仅消费 S4 解析视图和 S3 AST 适配束；已适配束通过 AST 重新定位实例命名空间，不二次作用域化。`site-runtime` 根入口提供 `renderBlock` / `renderBlockPage`、中性状态与增强运行时源码；旧 `RENDER_CONTRACT_VERSION=1` 保留。`compose` 根入口新增页面视图、清单 v2、历史中性落点的纯函数，回收区和旧清单由宿主读取传入。包依赖方向与生产 registry 不变。

**ADR-0093 阶段 2 增补（D-280、D-281）**：根门面增补站点根目录私有自定义板块与轻量脚本安全围栏导出——`MAX_CUSTOM_BLOCK_SCRIPT_BYTES`（32 KB 上限）、`validateCustomBlockScript`（基于仓库已有 TypeScript AST，无新增第三方依赖）、`loadProjectBlock`、`loadProjectBlockVariants`、`loadProjectBlocksCatalog`（严格禁止与官方板块重名并隔离单块故障）及 `projectBlockResourceView`。

**Stage 4 增补（ADR-0096 / D-289～D-291）**：
- 版本与清单 Schema 导出：`BLOCK_RESOURCE_RENDER_CONTRACT_VERSION = 4`、`SUPPORTED_BLOCK_RENDER_CONTRACT_VERSIONS`、`SupportedBlockRenderContractVersionSchema`、`ParamsNodeSchema`、`ParamsWidgetSchema`、`VariantHeaderSchema` 及类型 `ParamsUiMeta`、`ParamsWidget`、`VariantHeader`。
- `theme-catalog.ts` 根出口：常量表 `SITE_PALETTES`、`SITE_FONT_PAIRS`、`SITE_RADIUS_TIERS`、`SITE_BUTTON_KITS`、`SITE_SCALE_PRESETS`、`SURFACE_TONES`、`SURFACE_SPACINGS`、`SURFACE_WIDTHS`、`SURFACE_SEAMS`、`SCROLL_TRANSITIONS`、`HEADING_GROUPS`、`HEADING_PRESETS`，函数 `buildThemeTokensCss`、`renderHeadingLockupHtml`、`renderHeadingThumbnailSvg`，以及类型 `HeadingGroupSpec`、`HeadingLockupData`、`HeadingPresetSpec`、`ScrollTransitionSpec`、`SiteButtonKitSpec`、`SiteFontPairSpec`、`SitePaletteSpec`、`SiteRadiusTierSpec`、`SiteScalePresetSpec`。
- `block-render.ts` 根出口：四级图注装配 `assembleItemCaption`、`assembleItemExifLine` 与裁剪轻富文本清洗 `sanitizeRichTextHtml`、`renderRichTextHtml`，以及加载与渲染期的嵌套交互 `<a>`/`<button>`/`[role="button"]` 静态拦截。

### 5.6 `checks`

**一句话**：12 条规则的判定器集合——一条规则一个纯函数，输入内存快照，输出 `Diagnostic[]`，无 I/O。
**拥有**：`CHK-01`～`CHK-12` 的判定；每条规则绑定的 code 集合（`codes.generated.ts`，由脚本从 `diagnostics.md` 生成）；只读子集的可跑性；`CHK-10` 对 14 条模板校验的编排。
**不拥有**：读文件、解析项目、算 `inputDigest`、拼 `Conclusion`、决定退出码——读盘与结论装配是 `skill-cli` 的事（ADR-0019 / D-088）；分级（save/relation/source/publish）是 `checks.md` §3 的分组语义，本包只把它投影成 `RuleDescriptor.level` 只读字段（D-089）；任何文案。
**依赖**：内部 `core-schema`、`templates`、`ui-tokens`（CHK-10 要令牌全集）。第三方**零**——规则必须能在 `vitest` 里用内存样本跑。

```ts
export type RuleId = 'CHK-01' | 'CHK-02' | 'CHK-03' | 'CHK-04' | 'CHK-05' | 'CHK-06' | 'CHK-07' | 'CHK-08' | 'CHK-09' | 'CHK-10' | 'CHK-11' | 'CHK-12';
export interface RuleDescriptor { id: RuleId; title: string; codes: readonly DiagnosticCode[]; level: DiagnosticCategory; readOnly: true; requiresExternal: boolean; fn: RuleFn; }  // level = checks.md §3 的分组（D-089）
export type RuleFn = (input: CheckInput) => Diagnostic[];
export const RULES: readonly RuleDescriptor[];      // 12 条，顺序与 checks.md §3 一致
export interface CheckInput {                        // 只读快照，由 validation 装配
  project: Project; works: Work[]; pages: Page[]; assets: Asset[]; collections: Collection[];
  templates: TemplateBundle | { missing: Diagnostic[] };
  tokenNames: readonly string[];
  external: { gitClean?: boolean; originalsVerified?: boolean };
}
```

**Stage 4 增补（ADR-0096 / D-291）**：新增纯零 I/O 模块 `block-headings.ts` 并从根出口导出非阻断编辑建议函数 `detectConsecutiveHeadings`、`checkBlockEditorialReadiness` 与类型 `BlockEditorialAdvisory`、`ConsecutiveHeadingAdvisory`、`EditorialItemHint`；严守依赖边界，仅 `import` `@psb/core-schema`（不得导入 `@psb/templates` 或 `@psb/ui-tokens`），且不新增任何冻结诊断 `DiagnosticCode`。

### 5.7 `validation`

**一句话**：纯装配件——诊断 code 元数据、聚合去重、`blocking[]` / `excluded[]` 判定与报告形状；**不读盘、不跑规则、不拼 `Conclusion`**。
**拥有**：诊断 code 的元数据表（`VALIDATION_CODES`，条数以 `diagnostics.md` §6 为准）与查询；同 code 聚合去重（M07-R05）；阻塞语义（D-038：未映射模块硬阻塞、`reason: 'previously-published'` 升级、只读模式下 `wouldBlock`）；`assembleReport` 的统一报告与计数；`fromZodIssues`；`createDiagnostic` / `adoptDiagnostic`。
**不拥有**：规则判定（`checks`）；读盘、`CheckInput` 装配、`Conclusion` / `inputDigest` 计算、过期判断（`skill-cli`，ADR-0019 / D-088）；`RuleDescriptor.level` 的解释（`checks.md` §3，镜像在 `checks`）；退出码数值与 code→exit 映射表（`skill-cli`，真源 skill-commands.md §3.3/§3.4）；文案目录与插值（`i18n`）。
**依赖**：内部 `core-schema`、`i18n`、`checks`、`templates`、`project-io`（只读）、`git-service`（只读 status）。第三方**零**。

ADR-0019 的裁定（D-088）：`buildCheckInput` / `runChecks` / `computeConclusion` / `isConclusionFresh` 四个函数**不补进本包**——它们需要读盘层，与 §5.7「不拥有读盘」冲突；装配职责正式划给 `skill-cli`（`src/check-run.ts` / `src/check-input.ts`），本包只保留纯函数件。

```ts
export type CheckLevel = 'save' | 'publish';                    // 本包只关心这两级的阻塞语义
export interface CheckReport { level: CheckLevel; diagnostics: readonly Diagnostic[]; schemaIssues: readonly SchemaIssue[]; items: readonly ReportItem[]; blocking: readonly BlockingItem[]; excluded: readonly ExcludedItem[]; counts: DiagnosticCounts; schemaCount: number; }  // 无 exitCode、无 Conclusion：映射在 skill-cli
export function assembleReport(input: AssembleReportInput): CheckReport;
export function isBlocking(diagnostic: Diagnostic, level: CheckLevel): boolean;
export function aggregateDiagnostics(list: readonly Diagnostic[]): Diagnostic[];
export function countDiagnostics(list: readonly Diagnostic[]): DiagnosticCounts;
export function createDiagnostic(input: { code: string; params?: DiagnosticParams; target: DiagnosticTarget }): Diagnostic;
```

### 5.8 `compose`

S4 公开面按 ADR-0070 / D-218 增补 `resolvePageBlocks`、`composeBlockPages`、`createBlockSourceSnapshot`、
`blockSnapshotDigest`、`collectBlockReferences`、`computeBlockPageFreshness` 和 `blockPageArtifactInputs`。
输入使用 core-schema 的 BlockSourceSnapshot/BlockResourceView；输出使用 ResolvedBlock/ResolvedPageBlocks/BlockDependencySet。
实体沿用既有 v2 模型；文件读取、资源准入与参数校验由宿主/templates 注入。checks 的 `checkBlockContent`、
`checkBlockDeletion` 消费只读解析/引用事实；validation 的 `blockReferenceDiagnostics` 仅投影关系诊断，不引入 checks 依赖。

**一句话**：纯函数取材层——引用闭包、模块 → 页面、每语言产物清单（zod 源）与过期判定。
**拥有**：引用闭包（C-09：未引用素材一字节不出）；`follow` / `fixed` 展开；`Page.modules[]` 顺序（唯一权威）；每页 `inputs[]` 与 `inputDigest`；`SiteManifest` 的组装、回填（`finalizeManifest`）与序列化（**形状本身归 `core-schema`**，D-070）；五个 scope 的 `sourceFingerprints`；`hreflang` 表（D-021 靠 `pageId` 关联）；`ComposedSite.navigation` 的投影（顺序与文案取自 `Project.navigation`，渲染层不再排序，ADR-0017 / D-080）；`ComposedCatalogEntry.count` 的计算（ADR-0017 / D-078）；`ArtifactFreshness` 三态。
**不拥有**：写 html（`site-runtime`）；写盘（`skill-cli`）；生成派生图（`media`）；「模板是否接受某模块」的规则（`templates` 提供，编排层 `loadTemplate` 后校验，`compose` 不加载模板，ADR-0017 / D-074）；把 `planVariants` 结果装进 `assetFiles`（编排层传，ADR-0017 / D-084）。
**依赖**：内部只有 `core-schema`（十一个共享形状，D-070）与 `project-io`（`canonicalJson` / `scopeDigest` / `pageDigest`）。D-071 允许的 `media` / `i18n` 两条边本轮未用（派生图与固定文案都不在纯函数取材层）。第三方**零**——取材是产品核心语义，引第三方图/树库只是把复杂度搬进来。

构建期分两阶段（ADR-0016 / D-073）：`composeSite()` 产出 `ComposedSite`，其中 `manifest` 是**骨架**（没有 `pages[].bytes` / `sha256` / `builtAt` / `warnings`）；`site-runtime` 渲完 html 后由 `finalizeManifest()` 回填成最终 `SiteManifest`。两个 digest 口径要分清：`RenderContext.manifestDigest` 对骨架算、`publish-record.json` 的 `manifestDigest` 对最终 manifest 算。

```ts
// 十一个共享形状（SiteManifest / PageArtifact / AssetArtifact / ComposedSite / ComposedPage /
// ComposedNavEntry / RenderedPage / ComposeInput / SourceFingerprintScope / ArtifactFreshness 等）
// 定义在 core-schema（D-070）；SlotAssignment 例外，形状归 site-runtime（ADR-0017 / D-075）
export const SiteManifestSchema: z.ZodType<SiteManifest>;    // 从 core-schema 转发，不在此定义
export type SourceFingerprintScope = 'content' | 'project' | 'templates' | 'renderer' | 'assets';
export type ArtifactFreshness = { state: 'fresh' } | { state: 'stale'; scopes: SourceFingerprintScope[] } | { state: 'unknown'; reason: 'tool-version' | 'schema-version' };
export function composeSite(input: ComposeInput): Promise<Result<ComposedSite>>;   // 纯函数，不读盘、不加载模板（D-074）
export function finalizeManifest(input: { composed: ComposedSite; rendered: readonly RenderedPage[]; sha256Hex: (bytes: Uint8Array) => string; builtAt: string }): SiteManifest;  // D-073 回填
export function collectClosure(input: { pages: Page[]; collections: Collection[]; works: Work[]; assets: Asset[] }): Result<Asset[]>;
export function serializeManifest(manifest: SiteManifest): string;                 // canonicalJson，唯一序列化口径
export function computeFreshness(manifest: SiteManifest, current: Record<SourceFingerprintScope, string>, input: { toolVersion: string }): ArtifactFreshness;  // 当前版本由调用方注入（D-081）
```

**Stage 4 增补（ADR-0095 / D-287、D-288）**：根出口保持白名单精简集合（`composeSite`、`composeBlockPages`、`collectClosure`、`finalizeManifest`、`serializeManifest`、`computeFreshness`、`computeBlockPageFreshness`、`computeSourceFingerprints`、`SOURCE_FINGERPRINT_SCOPES`、`resolvePageBlocks`、`blockSnapshotDigest`、`createBlockSourceSnapshot`、`collectBlockReferences`、`blockPageArtifactInputs`、`createBlockPageView`、`finalizeBlockManifest`、`blockHistoryViews` 及类型 `BlockPageView`、`BlockManifestPage`、`BlockHistoryInputs`）；内部 `block-inputs.ts` 实现 `collection` 的 `sortBy`/`limit`、`collection`/`works` 的 `expand`、`itemOverrides`（含 `locationName`）局部覆写合成与 `link.role` 透传，`resolve-blocks.ts` 解析 `blockLink`、`surface` 与 `clickAction` 并将新字段纳入页级依赖指纹，`BlockPageView` 增加 `theme` 与 `pageHeading`，`finalizeBlockManifest` 按快照真实 `renderContractVersion`（`3 | 4`）校验与计算指纹。

### 5.9 `site-runtime`

**一句话**：渲染内核——把 `ComposedSite` + `TemplateBundle` 变成 html 字符串与相对路径，纯函数、不落盘。
**拥有**：插槽填充（`module.type` → `slot.accepts`）与 `data-slot` 钩子；`SlotAssignment` 形状本身（`slot` 字段类型 `SlotName` 归 `templates`，L0 不能依赖它，ADR-0017 / D-075）；`srcset` / `sizes`；`build-output.md` §8 的**唯一**路径实现（相对或 `basePath`，禁止混用）；`lang` / `hreflang` 输出；旧地址页与撤下页两种产物；`renderer.mjs` 受控沙箱（5s 超时、能力白名单、逃逸检测，ADR-0002；实现用 `node:vm`，ADR-0017 / D-083）。
**不拥有**：写文件（返回 `{ path, html }`）；Next.js 路由与静态导出（`apps/site-runtime`）；manifest（`compose`）；模板内容（`templates`）；任何让 `Date.now()` 进 html 的机会。
**依赖**：内部 `core-schema`（共享形状，D-070）、`templates`、`compose`（只用模型类型）、`ui-tokens`、`i18n`（旧地址页/撤下页固定文案与 lang 回退，ADR-0016 / D-071）。第三方 `react` + `react-dom/server`（`renderToStaticMarkup`，ADR-0016 / D-072 是「内核包不得有 React」的唯一例外，禁用 `react-dom/client` 与 `next`）。不引 `handlebars` / `eta`——模板已是 JSON 声明式，再加字符串模板引擎等于两套渲染语法。

```ts
export const RENDER_CONTRACT_VERSION: 1;
export function fillSlots(bundle: TemplateBundle, page: ComposedPage): Result<SlotAssignment[]>;
export function resolveHref(input: { from: string; to: string; basePath: string }): string;   // build-output.md §8
export function buildSrcset(input: { files: AssetArtifactFile[]; sizes: string }): string;
export interface RenderContext { locale: string; sourceLocale: string; basePath: string; manifestDigest: string; tokenNames: readonly string[]; }
export function renderPage(input: { site: ComposedSite; bundle: TemplateBundle; page: ComposedPage; ctx: RenderContext }): Promise<Result<RenderedPage>>;
export function renderMovedAlias(input: { page: ComposedPage; ctx: RenderContext }): Promise<Result<RenderedPage>>;
export function renderWithdrawn(input: { page: ComposedPage; ctx: RenderContext }): Promise<Result<RenderedPage>>;
export function runRendererScript(script: string, data: unknown, opts: { templateId: string; timeoutMs?: number }): Promise<Result<string>>;  // §12 沙箱；data = ComposedPage 全量 JSON 快照（D-084）；templateId 必填并进入诊断 target（D-076 / D-097）
```

**Stage 4 增补（ADR-0096 / D-289～D-291）**：升级 `BLOCK_RENDER_CONTRACT_VERSION = 4`（保留 `RENDER_CONTRACT_VERSION = 1`）；新增根导出 `BLOCK_SCROLL_TRANSITION_SOURCE`、`hasActiveScrollTransitions`、`SITE_SURFACE_SEAM_CSS`、`buildSiteThemeStylesheet` 及类型 `BlockOutputFile`、`BlockRenderBundle`、`RenderedBlockPage`；`renderBlockPage` 支持 `pageHeading` 自动抑制（保持 `withdrawn` / `moved-alias` 永不输出页头）、外置全局主题/接缝/转场 CSS 与按需外置三段式 `scroll-transitions.mjs`、`<body>` `data-button-kit` / `data-psb-light` 属性、`<section>` `data-tone` / `data-spacing` / `data-width` / `data-seam` / `data-scroll-transition` / `data-click-action` 属性、四级图注透传与整区点击嵌套交互静态拒绝（`block.incompatible` / `nested-interactive`），严格保持无 `'unsafe-inline'` CSP。

### 5.10 `ui-tokens`

**一句话**：黑金令牌的唯一来源——CSS 变量文件 + TS 侧名字常量 + 公开站断点白名单。
**拥有**：`tokens.css`（`template-contract.md` §7.1 的 **11 类 36 个**变量，D-047）；`TOKEN_NAMES`；`BREAKPOINTS`（`480 / 767 / 1120 / 1600`，T-Q06 要求 TS 侧复用）；`cssVar()`。
**不拥有**：组件；主题切换（`ui-kit`）；工作台断点（C-13 的 900 / 600 属于外壳，**不进** `BREAKPOINTS`）；任何媒体着色规则（C-11 由组件层保证）。
**依赖**：无（零依赖、无内部包）。第三方**零**。

```ts
export const TOKEN_NAMES: readonly string[];                     // template-contract.md §7.1 全集
export const BREAKPOINTS: readonly [480, 767, 1120, 1600];
export function cssVar(name: `--${string}`): string;             // 返回 `var(--x)`
// 资源子入口：ui-tokens/tokens.css（见 E2）
```

### 5.11 `ui-kit`

**一句话**：工作台外观层——行为基元封装 + 数据件封装 + 自研黑金组件，全仓唯一允许 import `@base-ui/react` 的地方。
**拥有**：`AppShell` / `SplitPane` / `Toolbar` / `StatusBadge` / `DiagnosisList` / `DeviceFrame` / `PreviewFrame` / `AddressInput` / `EmptyState` / `ReadOnlyBanner` / `ImportQueueRow` / `FieldGroup` / `WorkbenchTable` / `ConfirmDialog`；`ThemeProvider`；展示型 `DiagnosisView` 类型。
**不拥有**：任何业务判断、任何 `node:` API、任何 `fetch`；不读项目文件；不格式化诊断文案（只渲染调用方给的字符串）。
**依赖**：内部**仅** `ui-tokens`——明确**不** `import type` `core-schema` 的 `Diagnostic`（P-Q07）：`DiagnosisView` 是本包自有形状，`Diagnostic` → `DiagnosisView` 的映射写在 `apps/studio`。第三方 `@base-ui/react@1.9.0`（行为与无障碍；1.x 已有 3 次 breaking，故必须由本包封装）、`lucide-react`（纯向量图标依赖，见 `ADR-0120` / `D-321`，对外只经语义图标组件导出）、`clsx`、`@tanstack/react-table@9` + `@tanstack/react-virtual@3`、`pragmatic-drag-and-drop@4`。**这些第三方依赖只许在本包封装后对外暴露**，业务代码与 `apps/*` 直接 import 一律违规（§5.10.5 第 1 条）。

```ts
export interface DiagnosisView { code: string; severity: 'error' | 'warning' | 'info'; message: string; targetLabel: string; evidencePath?: string; }
export function DiagnosisList(props: { items: DiagnosisView[]; onJump?: (path: string) => void }): JSX.Element;
export function StatusBadge(props: { state: 'idle' | 'dirty' | 'saved' | 'checked' | 'fresh' | 'stale' | 'failed'; label: string }): JSX.Element;
export function PreviewFrame(props: { src: string; kind: 'preview' | 'published'; device?: 'desktop' | 'tablet' }): JSX.Element;
export function ReadOnlyBanner(props: { reason: string }): JSX.Element;
export function AppShell(props: { nav: React.ReactNode; main: React.ReactNode; aside?: React.ReactNode }): JSX.Element;
export function ThemeProvider(props: { children: React.ReactNode }): JSX.Element;
```

### 5.12 `skill-cli`

**一句话**：命令外壳——参数校验 → 调内核 → 落盘 → 退出码，零业务逻辑。
**拥有**：命令注册表；参数与 JSON 输出；**退出码映射的唯一实现**（`EXIT_BY_ERROR_KIND`，真源 skill-commands.md §3.3/§3.4）；`ERROR_KINDS` 九值常量；`init` / `check` / `build` / `publish` / `verify` 与 `session`（`begin` / `status` / `end` / `force-unlock`）的编排；唯一可写 `dist/**` 的包；`bin` 入口（可执行名 `psb`）。
**不拥有**：任何规则、任何 schema、任何渲染；不算指纹；不判断「能不能发布」（问 `validation`）；不做交互式提问；不自定义退出码语义（照抄 §3.3 的 0–6 七值）。
**依赖**：内部 L0–L7 全部（含 `i18n`，用于 CLI 文本输出）。第三方**零**：参数解析、ULID 与命令编排都是本包自有实现（ADR-0019 / D-086，`toolchain.md` §4.2 白名单没有 `commander`）；自写 ULID 的取舍见 D-086（26 位 Crockford base32：48 位时间 + 80 位 `randomBytes(10)`）。命令面与退出码表以 `docs/specs/skill-commands.md` 为准；**退出码表唯一真源在 skill-commands.md §3.3/§3.4**，本包常量只是它的镜像，不另起一套。

**公开面类型都是本包自有**（D-087）：`KernelDeps`（注入 now / newId / env / stdout，测试可复现）、`CommandSpec`（`options: readonly OptionSpec[]`，不用 zod）、`CommandOutcome`（`{ kind, value?, failure? }`，装得下成功载荷）、`Program`（`commands` / `globalOptions` / `run(argv)`，不是 commander `Command`）。

**W16 S6 共享读取转口（ADR-0074 / D-223）**：Studio 可复用 `loadContentTolerant(root, options)`、
`createNodeResourceSource(root)` 与 `loadProductionFamilyCatalog(source)`；它们分别复用既有容错读盘、
宿主资源来源和批准生产目录装配，不在 Studio 重写读取或准入逻辑。

```ts
export type ErrorKind = 'usage' | 'precondition' | 'schema' | 'diagnostics' | 'readonly' | 'locked' | 'env' | 'internal' | 'version';
export const ERROR_KINDS: readonly ErrorKind[];                                    // 9 个，skill-commands.md §3.4
export const EXIT_BY_ERROR_KIND: Readonly<Record<ErrorKind, 0 | 1 | 2 | 3 | 4 | 5 | 6>>;  // §3.3 的 0–6 七值，本包只做镜像
export interface KernelDeps { version: string; appVersion: string; builtinTemplatesDir?: string; productionStyleFamilyRoots?: readonly string[]; previewBasePath?: string; now(): Date; newId(): string; env: Readonly<Record<string, string | undefined>>; cwd: string; stdout(text: string): void; stderr(text: string): void; }
export interface CommandContext { cwd: string; deps: KernelDeps; json: boolean; }
export interface CommandOutcome { kind: ErrorKind | 'none'; value?: unknown; failure?: Failure; }
export interface CommandSpec { name: CommandName | `${CommandName} ${SessionAction}`; summary: string; options: readonly OptionSpec[]; writes: boolean; takesLock: boolean; implemented: boolean; }
export interface Program { commands: readonly CommandSpec[]; globalOptions: readonly OptionSpec[]; run(argv: readonly string[]): Promise<number>; }
export function createProgram(deps: KernelDeps): Program;
export async function main(argv: string[], deps: KernelDeps): Promise<number>;   // 退出码 = EXIT_BY_ERROR_KIND[kind]；不自己 process.exit
export function loadContentTolerant(root: string, options?: { skipPages?: boolean }): Promise<{ value: ContentLayers; issues: readonly SchemaIssue[] }>;
export function createNodeResourceSource(root: string): ResourceSource;
export function loadProductionFamilyCatalog(source: ResourceSource): Promise<Result<ProductionFamilyCatalog | null>>;
/** 「检查导出网站」的共享读取出口（ADR-0090 / D-272）：与 runExport 共用正式产物判定。 */
export function checkExportedSite(ctx: CommandContext, input: { global: GlobalArgs }): Promise<CommandOutcome>;
```

**内置预设根与逃生口**（D-095）：`KernelDeps.builtinTemplatesDir` 由装配方（`apps/site-runtime` / 测试）传入，仓内唯一实物是 `apps/site-runtime/templates`；未传时读 `PSB_BUILTIN_TEMPLATES` 环境变量（`BUILTIN_TEMPLATES_ENV`），这是开发期逃生口，不是产品契约。`bin` 指向 `dist/cli.js`，构建产物属阶段 2（D-096 的收尾轮）。

### 5.13 `i18n`

**一句话**：诊断与界面文案的唯一目录——`code` → 字符串，按 locale 取，缺键回退 `sourceLocale`；纯数据 + 插值，零 I/O、零第三方。
**拥有**：`codes/<locale>/*.json` 文案目录（62 条 `DiagnosticCode` 全覆盖，每个 code 一个键）；`t(code, params, locale)` 插值（占位符 `{name}`）；`LOCALES` 与 `SOURCE_LOCALE`；缺键回退到 `sourceLocale` 并在开发模式打一条日志（不抛错，不阻塞构建）。
**不拥有**：发 code（`checks` / `templates` / `git-service` 各自发，code 集合由 `core-schema` 的 `DIAGNOSTIC_CODES` 定）；severity 判定；任何业务规则；语言列表的读写与语言切换 UI（`project.json` 的 `locales` 由 `project-io` 读写，切换入口在 `apps/studio`）。
**依赖**：内部只有 `core-schema`（取 `DiagnosticCode` 与 `Locale` 类型）；本包处在 `core-schema` 之上的最低层（§3 的 L0+），不依赖任何其他包。第三方**零**——插值是几十行纯函数，引 `i18next` 等于把「缺键怎么办」换成别人的默认值，还要把运行时拖进 CLI。

```ts
export type { Locale } from '@psb/core-schema';     // 形状归 core-schema，本包只转发
export const LOCALES: readonly Locale[];            // 首项为 SOURCE_LOCALE
export const SOURCE_LOCALE: Locale;                 // 'zh-CN'，缺键回退目标
export type MessageParams = Record<string, string | number | boolean | string[]>;
export function t(code: DiagnosticCode | string, params?: MessageParams, locale?: Locale): string;  // 缺 code 时返回 `[code]` 占位而非抛错
export function hasMessage(code: string, locale: Locale): boolean;
export function missingKeys(locale: Locale): readonly string[];   // 开发态自检；CI 断言为空集
```

## 6. Monorepo 内的契约测试点

放在 `tests/contracts/<a>--<b>.test.ts`，跑在 `pnpm check` 里。判据：**只验两个包之间那一条承诺**，不重跑对方单测。

| # | 契约 | 测什么 | 位置 |
| --- | --- | --- | --- |
| T1 | `core-schema` × 六份规格 | 62 条 code 与 `diagnostics.md` §6 集合相等；12 条不变量各一条测试；`params` 键名与表一致 | `tests/contracts/schema--specs.test.ts` |
| T2 | `checks` × `diagnostics` | 每条规则声明的 code ⊆ 表；60 个非 `check.*` code 至少被一条规则或板块/迁移检查引用（ADR-0001 §4 / ADR-0119） | `tests/contracts/checks--diagnostics.test.ts` |
| T3 | `templates` × `diagnostics` | 14 条加载校验的 code、级别、**执行顺序**与 `template-contract.md` §11 一致；短路行为有测试 | `tests/contracts/templates--diagnostics.test.ts` |
| T4 | `compose` × `templates` | `accepts` 不覆盖时返回阻塞项而非静默丢弃（T-Q05）；章节下标不因模板重排而漂移 | `tests/contracts/compose--templates.test.ts` |
| T5 | `compose` × `build-output` | `SiteManifestSchema` round-trip；五个 scope 齐全；`<slug>/index.html`；`builtAt` 不进指纹 | `tests/contracts/compose--manifest.test.ts` |
| T6 | `checks` × `validation` | `Conclusion` 形状与 `inputDigest` 算法与 `checks.md` §5 一致 | `tests/contracts/checks--validation.test.ts` |
| T7 | `validation` × `diagnostics` | 同一 code 在 save / publish 两级 severity 不冲突；`reason: 'previously-published'` 只在 publish 出现（D-038） | `tests/contracts/validation--blocking.test.ts` |
| T8 | `project-io` × `media` | `project-io` 里 `createHash` / `sha256File` 出现次数 = 0（P-Q04 + F9）；调用方传入的摘要与 `media.sha256File` 对同一字节结果一致 | `tests/contracts/project-io--media.test.ts` |
| T9 | `site-runtime` × `build-output` §8 | 渲染出的 `href`/`src` 与 `resolveHref` 同源；相对与 `basePath` 不混用 | `tests/contracts/runtime--links.test.ts` |
| T10 | `ui-tokens` × `templates` | `tokens.allowed` ⊆ `TOKEN_NAMES`；断点 ⊆ `BREAKPOINTS` | `tests/contracts/tokens--templates.test.ts` |
| T11 | 全域边界 | F1–F9 无违规；13 包 `exports` 形状一致（只有 `.` 与已登记例外）；公共面快照与源码一致 | `tests/contracts/boundaries.test.ts` |
| T12 | `i18n` × 六份冻结规格 | 规格里 5 处 `packages/i18n` 引用（`diagnostics.md` §6 头注与 §9 门禁 3、`build-output.md` §3 的 `warnings`、`template-contract.md` §9 的模板令牌可读名、`ARCHITECTURE.md` §6.5）都能在包内找到对应导出；62 条 code 在每个 locale 都有键（`missingKeys()` 为空集） | `tests/contracts/i18n--specs.test.ts` |

## 7. 反例清单

| # | 反例 | 为什么当场就是错的 |
| --- | --- | --- |
| 1 | `core-schema` 里 `import { execa }` 或 `import fs`，「先读一下 project.json 再校验」 | F4 破了最底层；schema 包一旦有 I/O，Studio 前端就没法 import 类型 |
| 2 | `ui-kit` 里用 `node:fs/promises` 在组件里读主题文件 | F3 + G5；包在浏览器里直接崩，外观层还多了业务副作用 |
| 3 | `site-runtime` 里 `dialog.showMessageBox()` 或 `window.alert()` | 「内核不弹窗」是 §11.1 的禁止行；弹窗属于壳（Electron main） |
| 4 | `checks` 里把「标题超过 20 个字符」拼进 `params.message` | 违反 G3；换语言要重写规则，Skill 只能靠正则抠文案 |
| 5 | `skill-cli` 里自己写 `if (works.length === 0) throw new Error('没有作品')` | CLI 拥有业务逻辑后，Studio 走 HTTP 时要复制一份；两份判断迟早不同 |
| 6 | `compose` 里 `import type { GitService }` 再用 `as unknown as` 注入，声称「无运行时依赖」 | F8；不开 `tsPreCompilationDeps` 根本查不出，边界变成自证 |
| 7 | `project-io` 与 `media` 各写一份 `sha256File`（一个 `node:crypto`、一个哈希 sharp 输出） | `build-output.md` §14.3 要求三函数唯一实现（`sha256File` 的唯一实现在 `media`，P-Q04）；两份必在换行归一与分块策略上分叉，也会把实现顺序倒回 `media → project-io`（F9） |
| 8 | `compose` 里 `import { renderPage }`，「边取材边渲染」 | F7；`template-contract.md` §6.3 已把连接判给运行时，取材层认识渲染就再拆不开 |
| 9 | `ui-tokens` 里加 `--workbench-sidebar: 280px` 并让公开站模板消费 | 公开站资产里出现工作台尺寸；C-11 令牌被布局污染 |
| 10 | 某包 `exports` 写成 `"./*": "./dist/*.js"`，或 `templates` 里 `import { composeSite }` 再靠运行时注册表绕回 | E1 让白名单退化成目录；注册表让编译器与门禁都看不见环，单跑任一包必失败 |

## 8. 初始化顺序与阶段 0 空壳

### 8.1 阶段 0：13 个空壳（一次建齐）

依赖顺序不决定建壳顺序——空壳必须一次建全，否则门禁没有检查对象。每包只有三样东西：`package.json`（§4 的白名单 + `files` + `sideEffects`）、`tsconfig.json`（extends 根 `tsconfig.base.json`）、`src/index.ts`（`export {}` 加一行 TODO 指向本文小节）。

验收：`pnpm install && pnpm check` 全绿；故意把某包 `exports` 改成 `"./*"`，`boundaries.test.ts` 必须失败。

### 8.2 阶段 1：拓扑序（按依赖，不按重要性）

| 序 | 包 | 进入阶段 1 的范围 | 前置 |
| --- | --- | --- | --- |
| 1 | `core-schema` | 全部 schema + `Result`/`Diagnostic` + 62 条 code 常量 + 地址纯函数 | — |
| 2 | `i18n` | `codes/zh-CN` 全量 + `t()` + `LOCALES` + 缺键回退（ADR-0004：紧跟 `core-schema`） | 1 |
| 3 | `ui-tokens` | `tokens.css` + `TOKEN_NAMES` + `BREAKPOINTS` | — |
| 4 | `project-io` | 读写 + `canonicalJson` / `scopeDigest` + 原子写 + `.lock`（ADR-0003 三可选字段）+ `resolveWritePermission` | 1 |
| 5 | `media` | `sha256Hex` / `sha256File` / `readImageMeta` / 单线程 `renderVariants` | 1 |
| 6 | `git-service` | `probeGit` / `createGitService` / 串行队列 | 1 |
| 7 | `templates` | 加载器 + 14 条校验 + 1 套内置预设（`editorial-black`） | 1、3 |
| 8 | `checks` | 先 3 条规则（建议 CHK-01 / CHK-02 / CHK-10） | 1、3、7 |
| 9 | `validation` | `runChecks` 单级 + `Conclusion` + 过期判断 + 阻塞分级（退出码归 `skill-cli`） | 2、4、6、7、8 |
| 10 | `compose` | 单页取材 + 闭包 + `SiteManifest` + `computeFreshness` | 1、4、5、7 |
| 11 | `site-runtime` | `renderPage` + `resolveHref` + `buildSrcset`（沙箱后补） | 1、3、7、10 |
| 12 | `skill-cli` | `init` / `check` / `build` 三命令 + 退出码表（§3.3/§3.4） | 全部 |
| 13 | `ui-kit` | **不进阶段 1**（D-012：Studio 在阶段 2） | 3 |

与 `ROADMAP.md` §4.3 的顺序偏差只剩一处必须记账：

- `ui-tokens` 提前到第 3 位：`checks.md` 的 CHK-10 输入集合含「`packages/ui-tokens` 的变量全集」，留到阶段 2 会让 CHK-10 一半校验无法实现。
- （已消解）`media` 曾被提到 `project-io` 之前：当时理由是 `project-io` 依赖 `media` 的哈希原语。P-Q04 已定 `sha256File` 的唯一实现在 `media`、`project-io` 不依赖它（F9，摘要由调用方传入），实现顺序恢复为 `core-schema → project-io → media`，与 `ROADMAP.md` §4.3 一致，**不再需要改 ROADMAP**。

## 9. 已关闭的待决项（P-Q，2026-10-18）

> 本文的 `P-Q` 表示**包问题**，与 `ARCHITECTURE.md` 的 `P-01`～`P-11` 无命名关系，也不是它们的子编号。2026-10-18 站长拍板后七项全部有结论，本节为「结论 + 依据」，**剩余未决项为 0**。

| 编号 | 事项 | 已定结论 | 依据 |
| --- | --- | --- | --- |
| P-Q01 | `site-runtime` 在 §7 是 `apps/` 宿主、`templates` 在 D-024 是「数据不是包」，本文按 `packages/*` 写 | 已定：确认作为 `packages/*`，收窄形态按原文——`packages/site-runtime` 只收渲染内核（纯函数、不落盘），`apps/site-runtime` 只剩 Next 路由与静态导出驱动；`packages/templates` 收加载器与预设清单逻辑，用户自定义模板永远不装 npm 包。**2026-10-18 追补（D-064）**：五套预设的**数据**在 `apps/site-runtime/templates/`（以 `template-contract.md` §3.2 为准），根目录由 app 装配时注入 `resolveTemplate`，包内不硬编码 | 站长拍板（原三选一：改切法／`templates` 改名 `template-loader` 或并入 `compose`／`site-runtime` 退回 `apps/`，均不采用） |
| P-Q02 | `packages/i18n` 原不在包清单内，但六份冻结规格引用它 5 处 | 已定：ADR-0004——恢复 `packages/i18n` 为第 13 个包（§1 一行、§3 一条边、§5.13、§8.2 第 2 位）；D-014 的包计数由 12 改 13，其余三条（平铺、不加壳包、超 15 包或出现第二个消费方才分组）不变 | `docs/adr/0004-restore-i18n-package.md` |
| P-Q03 | `checks.md` §14 要求 12 条规则在 `packages/checks` 里一条一函数，而 §7 只列 `validation` | 已定：`checks` = 判定器（无 I/O，一条规则一个纯函数），`validation` = 引擎（装配、分级、结论、过期）；退出码映射归 `skill-cli`（§5.7 / §5.12） | 站长拍板（单包合并的备选不采用） |
| P-Q04 | `sha256File` 归属会逼 `media` 先于 `project-io` 实现，与 `ROADMAP.md` §4.3 相反 | 已定：`sha256File` 归 `media`（唯一实现）；实现顺序维持 `core-schema → project-io → media`，`project-io` 不依赖哈希；F9 禁止 `project-io` import `media`，需要摘要时由调用方传入已算好的 `sha256`。**不动 `ROADMAP.md`** | 站长拍板 |
| P-Q05 | §7 的 `address` 包是否并入 `core-schema` | 已定：并入。`checkAddressFormat` 与 `RESERVED_ADDRESSES` 留在 `core-schema`，13 包清单里没有 `address` | D-Q05 + 站长拍板（不并入则须再增一包） |
| P-Q06 | `skill-cli` 的命令面、参数与退出码表属 G-06（已写） | 已定：以 `docs/specs/skill-commands.md` 为准——§2.1 命令面（`init` / `check` / `build` / `publish` / `verify` + `session` 四子命令）、§3.3 退出码 0–6、§3.4 九个 errorKind；`packages/skill-cli` 的 `ERROR_KINDS` / `EXIT_BY_ERROR_KIND` 只是镜像。**退出码表唯一真源在 skill-commands.md §3.3/§3.4** | `docs/specs/skill-commands.md` |
| P-Q07 | `ui-kit` 能否 `import type` `core-schema` 的 `Diagnostic` | 已定：不可以。`ui-kit` 只吃自有 `DiagnosisView`（`code` / `severity` / `message` / `targetLabel` / `evidencePath`），`Diagnostic` → `DiagnosisView` 的映射写在 `apps/studio`；`ui-kit` 内部依赖仅 `ui-tokens` | 站长拍板 + F3 + G3 |

**本文的冻结条件**：P-Q01～P-Q07 全部有结论（已达，剩余未决项为 0）；13 包 `exports` 白名单在阶段 0 落地且 `boundaries.test.ts` 可跑；T1、T3、T5、T11、T12 五条契约测试在阶段 1 结束前有实现。
