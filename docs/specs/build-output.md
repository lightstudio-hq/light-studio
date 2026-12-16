---
title: 构建产物与指纹
summary: dist 结构、manifest 字段、指纹算法、过期判断、预览与发布（G-08）
status: frozen
frozen: 2026-10-18
updated: 2026-12-08
sources:
  - docs/specs/data-model.md
  - docs/specs/project-layout.md
  - docs/ARCHITECTURE.md
  - docs/adr/0096-render-contract-v4-and-site-chrome.md
  - docs/adr/0097-self-hosted-single-admin-mode.md
---
# 构建产物与指纹（G-08 · v1.0 已冻结）

> **状态：已冻结 2026-10-18**（v1.0）。上级决策见 `docs/ARCHITECTURE.md` D-001～D-035；本文件已无待确认项。冻结后任何改动必须开 ADR 写进 `docs/adr/`，不得就地改。
> **上游**：PRD v0.32（M01-R03 真实预览、M06-R01 按引用输出、M06-R05 旧地址不跳转、M07-R04 结论绑定受检状态、M07-R08 逐件阻塞留档）、《MODULES.md》对应规则索引、`ARCHITECTURE.md` D-003 / D-004 / D-013 / D-018 / D-021 / D-028 与 §11.4 / §11.6
> **下游**：`data-model.md`（G-01，字段形状）、`checks.md`（G-04，结论过期判断）、`packages/compose`（引用闭包）、`apps/site-runtime`（渲染与写出）、`packages/skill-cli`（`build` / `verify` 命令）
>
> 本文只定义**产物长什么样、指纹怎么算、过期怎么判**。不定义页面版式（G-05）、不定义检查规则内容（G-04）、不定义部署方式——产品明确不代部署，产物必须能被用户自己拖到任何静态托管上。

---

## 1. 约束（来自已拍板决策，不再讨论）

| # | 约束 | 来源 | 对产物的直接后果 |
| --- | --- | --- | --- |
| C1 | 每种语言一份**独立**产物，不做 `/en/` 子路径单产物 | D-018 | `dist/<locale>/` 自包含：自己的地址池快照、自己的导航、自己的 manifest。任一语言可单独上传 |
| C2 | 地址池按语言独立，允许跨语言同名 | D-021 | 产物内不得出现「从别的语言的地址推导本语言地址」的逻辑；跨语言关联只靠 `pageId` |
| C3 | 只输出「选定页面 + 实际引用的合格作品与必要图片」 | M06-R01 | 素材库里未发布的照片**一个字节都不进 dist**；`assets[]` 是引用闭包的结果，不是全库拷贝；发布级 `--exclude` 先于闭包计算生效，被排除页面/作品及其专属素材不进入产物（`skill-commands.md` §5.4） |
| C4 | 保存 ≠ 检查 ≠ 上线；真实预览必须与已生效结果区分 | M01-R03 | 预览目录与正式目录物理分离；发布只从新构建的产物走，不接受「预览就地转正」 |
| C5 | 检查结论绑定受检状态，外部变化要让结论过期 | M07-R04 | 产物必须记录**输入指纹**，让人在只读状态下也能判断「结论还算不算数」 |
| C6 | 撤下保留地址、旧地址不自动跳转 | M06-R05 | 旧地址页与撤下页是**两类不同产物**，都要进清单，都不能自动跳转 |
| C7 | 静态导出（Next.js static export），无服务端 | D-004 | 产物是纯文件；任何需要重写/重定向的能力都不能依赖服务器配置 |
| C8 | 用户可能部署到任意子路径 | PRD（不代部署） | 产物内部链接一律相对化，或用可配置 `basePath`，禁止硬编码根路径 |

---

## 2. `dist/` 结构

```text
dist/
├─ .preview/                        # 预览专用（可整目录删除，永不参与发布）
│  └─ <locale>/                     # 与正式产物同构，便于比对
├─ .staging/                        # 构建中的临时产物（成功后 rename，失败清理）
│  └─ <locale>-<buildId>/
├─ .trash/                          # 被替换下来的旧产物（保留最近 1 次，便于回滚）
│  └─ <locale>-<ts>/
├─ build-index.json                 # 工具读的索引：本机现存哪些语言的产物、各自 manifest 摘要
└─ <locale>/                        # 正式产物，每语言一份，自包含
   ├─ index.html                    # 该语言的首页（页面地址由 addresses 决定，见 §8）
   ├─ about/index.html …            # 其余页面：一律 `<slug>/index.html`（D-030）；旧地址页与撤下页也落在各自 slug 下（§9），不单开目录
   ├─ assets/
   │  ├─ <sha12>-<w>.avif           # 派生图：内容寻址（§7）
   │  ├─ <sha12>-<w>.webp
   │  └─ …                          # 原图永不进入 dist
   ├─ site-manifest.json            # 构建清单（§3），产物自证
   ├─ publish-record.json           # 最近一次发布记录（§10），仅正式产物有
   ├─ sitemap.xml                   # 可选（B-Q04）
   └─ robots.txt                    # 可选（B-Q04）
```

**每个产物的职责**

| 产物 | 职责 | 谁写 | 谁读 |
| --- | --- | --- | --- |
| `*.html` | 访客可见内容；相对链接；不带任何构建期占位符 | `site-runtime` | 访客 / 托管 |
| `assets/<sha12>-<w>.<ext>` | 派生图（不裁切、保色） | `packages/media` | 浏览器 |
| `site-manifest.json` | 自证：这份产物由哪些输入、哪版工具、哪个预设生成 | `packages/compose` | 工具（`verify` / 过期判断）、用户排障 |
| `publish-record.json` | 发布留档：逐页阻塞结论、产物哈希、上一版 id | `skill-cli publish` | 工具（回滚判断）、用户查阅 |
| `build-index.json` | 本机索引：现存语言的清单 | `skill-cli build` | 工具（不进入任何语言目录，不参与部署） |

`build-index.json` 的字段取最小集（D-097）：`{ schemaVersion, buildId, builtAt, formal, preview }`，`formal` / `preview` 按语言各记 `buildId` / `dir` / `pages` / `warnings` / `manifestDigest` / `builtAt`。它只是缓存，真相在 `site-manifest.json`，缺了可重建。

`.preview/` `.staging/` `.trash/` 三个目录**永不进入部署范围**；它们的名字以点开头，避免被常见静态托管上传。

---

## 3. `site-manifest.json` 字段表

每语言产物根下一个，`dist/<locale>/site-manifest.json`。**只描述本语言**（C1）。

| 字段 | 类型 | 可空 | 用途与约束 |
| --- | --- | --- | --- |
| `schemaVersion` | `1`（字面量） | 否 | 清单格式版本。与 `project.json` 的 `schemaVersion` **分开**：一个是产物格式，一个是项目格式 |
| `toolVersion` | `string` | 否 | 生成它的工具版本（semver，见 B-Q07）。版本变了 ⇒ 渲染行为可能变 ⇒ 整份产物过期 |
| `renderContractVersion` | `number` | 否 | 渲染契约版本（模板接口的兼容号）。与 `toolVersion` 分开记，因为换模板不改工具版本 |
| `builtAt` | `string`（ISO 8601，UTC，毫秒） | 否 | **只用于展示与排障，禁止参与指纹**（反例见 §12-2） |
| `buildId` | `string`（`ulid`） | 否 | 本次构建标识；`publish-record.json` 用它指认「发的是哪一次」 |
| `locale` | `string`（BCP-47 子集） | 否 | 本产物的语言；与目录名一致，不一致即校验失败 |
| `sourceLocale` | `string` | 否 | 内容缺该语言时的回退语言（来自 `project.site.sourceLocale`） |
| `preset` | `string` | 否 | 模板预设名（`templates/` 下的目录名） |
| `presetDigest` | `sha256` | 否 | 预设目录全部文件的内容摘要（§4.3）。换模板必然变 |
| `site` | `{ name, author, basePath }` | 否 | 站点级展示信息 + 部署子路径（`basePath` 缺省 `""`，C8） |
| `pages` | `PageArtifact[]` | 否 | 本语言实际输出的页面（含旧地址页与撤下页），见 §3.1 |
| `assets` | `AssetArtifact[]` | 否 | 引用闭包内的派生图，见 §3.2 |
| `sourceFingerprints` | `Record<Scope, sha256>` | 否 | 输入指纹，见 §4。`Scope = 'content' \| 'project' \| 'templates' \| 'renderer' \| 'assets'`（五个，ADR-0002 追加 `assets`；ADR-0016 订正此行的旧四值） |
| `inputCounts` | `{ works, assets, pages, collections }` | 否 | 参与本次构建的**去重实体数**（不是引用次数），用于人工核对「是不是少了一半」 |
| `warnings` | `{[code]: count}` | 可空 | 构建期非阻塞诊断**按 `code` 计数**，不存 `params` 与文案（文案走 `packages/i18n`） |

### 3.1 `PageArtifact`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `ulid` | `kind` 为 `page` / `moved-alias` / `withdrawn` 时是 `Page.id`；为 `detail` 时是 `Work.id`（作品详情页不是 `Page` 实体，`detail-preset` 只是版式）。旧地址页指向**新地址所在页**的 id |
| `kind` | `'page' \| 'detail' \| 'moved-alias' \| 'withdrawn'` | 四类产物，见 §9 |
| `path` | `string` | 相对产物根的路径，含扩展名（`about/index.html`）；不带前导斜杠 |
| `address` | `string` | 本语言的 slug（不含扩展名）：`detail` 取 `project.addresses[locale][workId]`，其余取 `[pageId]`；旧地址页填**旧 slug** |
| `title` | `string` | 兜底标题（`<title>` 与 404 提示用） |
| `bytes` | `number` | 文件字节数（`verify` 用） |
| `sha256` | `sha256` | 该 html 文件内容摘要 |
| `inputDigest` | `sha256` | **本页**输入的摘要（§4.4），过期判断的主键 |
| `inputs` | `{path, sha256}[]` | 本页读过的源文件（内容 + `project.json` + 模板片段），按路径排序 |
| `indexable` | `boolean` | 是否进 sitemap / 是否加 `noindex`；`moved-alias` 与 `withdrawn` 恒为 `false` |
| `hreflang` | `{locale, address}[]` | 其他语言的同 id 页面（D-018 / D-021：靠 id 关联）。首版是否输出见 B-Q06 |

### 3.2 `AssetArtifact`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `assetId` | `ulid` | 对应 `Asset.id` |
| `sha256` | `sha256` | 原图内容指纹（与 `Asset.sha256` 一致，用于核对没有换成别的图） |
| `width` / `height` | `number` | 原图尺寸（派生图只缩放不裁切，比例据此推导） |
| `files` | `{path, w, format, bytes, sha256}[]` | 该图的所有派生档位，按 `w` 升序 |
| `usedBy` | `ulid[]` | 引用它的**产物 id**：正页/旧地址页/撤下页取 `PageArtifact.id`（即 `Page.id`），作品详情页取 `Work.id`（detail 页的 `PageArtifact.id` 就是作品 id）。同一素材被同一页的多个模块引用只计一次，按 id 排序（ADR-0017 / D-079） |

---

## 4. `sourceFingerprints` 算法

### 4.1 规范化（先定字节，再谈哈希）

1. **换行**：一律 LF。读入时把 `\r\n` 与 `\r` 归一为 `\n`（Windows 上同一个文件两次 checkout 可能不同，不归一会让指纹抖动）。
2. **编码**：UTF-8，**无 BOM**；写产物时同样不带 BOM。
3. **JSON**：解析后按 `canonicalJson` 重新序列化，**不直接哈希源文件字节**（缩进、键序、尾随空格都不该影响指纹）。
4. **Markdown**：哈希**归一换行后的原始字节**（正文空白是有语义的，不做格式化）。
5. **数字**：整数十进制、无前导 `+`、无指数、`-0` 归一为 `0`。
6. **字符串**：`JSON.stringify` 的转义规则；不做 Unicode 归一（NFD/NFC 归一会让不同输入源产生同一指纹，掩盖真实差异）。

```ts
// packages/project-io/src/canonical.ts —— 唯一实现，任何人不得另写一份
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();                 // 键排序：字节序，非 localeCompare
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson((value as any)[k])).join(',') + '}';
}
```

**数组顺序有语义，禁止排序**（`Work.members`、`Module.entries`、`navigation` 的顺序都是产品语义）。

### 4.2 单文件摘要

```ts
async function sha256File(relPath: string): Promise<string> {
  const raw = await readFile(abs(relPath));
  const text = decodeUtf8Strict(raw);                     // 非法 UTF-8 直接报错，不猜
  const bytes = relPath.endsWith('.json')
    ? Buffer.from(canonicalJson(JSON.parse(text)), 'utf8')
    : Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8');  // md / ts / css / svg 等
  return sha256Hex(bytes);                                // packages/media 提供实现
}
```

### 4.3 作用域（Scope）

| Scope | 包含哪些文件 | 为什么必须并入 |
| --- | --- | --- |
| `content` | `content/**/*.md`、`content/*.json`（含 `assets.json`、`collections.json`） | 任何内容改动都可能改变某页输出 |
| `project` | `project.json`（含 `addresses` 与 `site`） | 改地址会改变链接与 canonical；改 `preset` 会换模板 |
| `templates` | 本次使用的**那一个**预设目录下全部文件（含 `template.json`） | 换模板但内容不变时，输出必然变 |
| `renderer` | `renderContractVersion` + `toolVersion` 字符串拼接后的摘要（**没有文件列表**） | 工具升级会改变渲染，内容没变也要作废 |
| `assets` | `assets/originals/**` 与 `assets/public/**` 的字节指纹（**ADR-0002 追加的第五个 scope**） | 原图被外部工具原地替换、或派生图被手改时，`content` 与 `project` 都不变，但产物已经错了 |

```ts
// ADR-0008：哈希原语由调用方注入——sha256Hex 的唯一实现在 packages/media（P-Q04），
// project-io 只拥有拼接口径，源码里不落任何哈希实现（T8 / F9）。
function scopeDigest(entries: {path: string, sha256: string}[], sha256Hex: (bytes: Uint8Array) => string): string {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const lines = sorted.map(e => `${e.path}\u0000${e.sha256}`).join('\n');
  return sha256Hex(Buffer.from(`v1\n${lines}\n`, 'utf8'));   // 前缀定版本，前置换行防拼接歧义
}
```

`sourceFingerprints[scope] = scopeDigest(files(scope), sha256Hex)`；`presetDigest` 复用同一函数（只有 `templates` 这一组）。

**`renderer` 是唯一没有文件列表的 scope**：它不套 `scopeDigest(files(scope))`，直接用同一哈希原语算 `sha256Hex(Buffer.from('v1\n' + renderContractVersion + '\n' + toolVersion + '\n', 'utf8'))`——前缀沿用 `v1` 口径，两个版本号各占一行，避免拼接歧义（ADR-0016 / D-067）。

**第五个 scope `assets` 的算法规格（ADR-0002）**：不逐字节重算全部原图（那是几十 GB）。scopeDigest 的输入是「`assets`.json 里记录的 (path, sha256)」+「实际文件的 (size, mtime)」两项的并集：size 或 mtime 与 `assets`.json 记录不符时，先重新哈希该文件并回写目录，再参与摘要。**发布级检查强制对实际进产物的原图做一次完整哈希**（数量有限、一次性），保存级只做 size/mtime 粗筛。这样「只换原图、路径与大小都不变」这一类在发布前一定会被抓到，而日常保存不会因 300 张图变慢。

**为什么两级（逐文件 → 清单）而不是一次性哈希整个目录**：单次哈希无法回答「哪个文件变了」，而界面要能告诉作者「你改了 `works/01H….md`」；更关键的是**页面级过期**需要按文件粒度重算（§4.4）。

### 4.4 页面级摘要

```ts
// 一个页面的输入 = 渲染它时真实读过的文件集合（由 compose 记录，不是猜）
// 展开规则：页面 → 模块取材（follow 展开为合集成员、含下级）→ 作品 → 素材；
//          再并入 project.json（地址、导航、站点设置）与模板片段文件。
function pageDigest(inputs: {path: string, sha256: string}[], sha256Hex: (bytes: Uint8Array) => string): string {
  return scopeDigest(inputs, sha256Hex);   // 与 scope 同一算法，只是输入集合不同
}
```

`.preview` 与正式产物的 `page.inputs` 必须一致——同一份渲染代码（D-013），不允许预览读的文件集合与发布不同。

---

## 5. 过期判断（只读，不重建）

给定 `dist/<locale>/site-manifest.json` 与当前工作区，三类判断都能只读完成：

| 判断 | 做法 | 复杂度 |
| --- | --- | --- |
| **产物是否过期** | 重算 `content` / `project` / `templates` / `renderer` / `assets` 五个 scope 摘要，与清单逐项比对；任一不等 ⇒ 过期 | O(项目文件数) |
| **某页是否过期** | 只重算该页 `inputs[]` 里列出的文件（清单已存了路径与旧哈希），拼成 `pageDigest` 与 `inputDigest` 比 | O(该页引用文件数) |
| **产物文件是否损坏/被替换** | 逐个比对 `pages[].sha256` / `assets[].files[].sha256` 与实际字节 | O(产物大小) |

判定语义（三段，不要合并成一个布尔值）：

```ts
type ArtifactFreshness =
  | { state: 'fresh' }                                   // 五 scope 全等
  | { state: 'stale'; scopes: Scope[] }                  // 哪些 scope 变了
  | { state: 'unknown'; reason: 'tool-version' | 'schema-version' }; // 旧工具看不懂新清单
```

- `stale` 不自动重建，只把结论标为「过期，需重跑检查」（M07-R04）。
- `renderer` scope 变更时，页面级判断**失去意义**（渲染行为变了），一律按产物级 stale 处理。
- `unknown` 只由**版本对不上**触发（ADR-0016 / D-067）：`schema-version` = 产物 `schemaVersion ≠ 1`；`tool-version` = 产物 `toolVersion` 与当前工具版本**任意不等**（主/次/补丁任一不同都可能改变渲染）。版本相同而 scope 不同仍走 `stale`。
- 判断过程**只读**：不得写入 `dist/`、不触碰 Git、不解锁任何东西。

---

## 6. 预览与已发布

```text
build  --staging--> dist/.staging/<locale>-<id>/  --rename--> dist/<locale>/   (正式)
build  --preview--> dist/.staging/<locale>-<id>/  --rename--> dist/.preview/<locale>/  (预览)
```

| 规则 | 说明 |
| --- | --- |
| 预览不写正式目录 | 正式目录只在 `publish` 时被替换；预览永远写 `.preview/` |
| 预览不可转正 | 即使指纹完全相同，`publish` 也**重新构建一次**，而不是把 `.preview/` 改名。理由：预览可能被工具之外的进程改过（编辑器、杀毒、用户手改），转正会把不可信内容带上线 |
| 原子替换 | 先把旧目录 `rename` 到 `.trash/<locale>-<ts>/`，再把 staging `rename` 到目标；两步都失败可回滚（Windows 上不允许 rename 覆盖非空目录，所以必须两步） |
| 失败清理 | staging 失败即删；`.trash/` 只保留最近 1 次，其余删除 |
| `.preview/` 可随时删除 | 它没有任何所有权信息；删了只会让预览重新构建 |

**为什么不能原地覆盖**：`next export`/自写渲染都是多文件写入，中途崩溃会留下「一半新一半旧」的站点，而 HTML 之间互相引用，半新半旧比全旧更危险（可能出现指向不存在资源的 404）。原子替换把「可见状态」限制在两个取值：上一版，或这一版。

---

## 7. 图片派生

| 项 | 规则 |
| --- | --- |
| 只缩放不裁切 | M05 要求展列保留原比例；裁切会把作者构图改掉（C-11 保色同理：不做滤镜、不改色彩空间为 sRGB 以外的值） |
| 档位 | 固定档 `480 / 960 / 1440 / 2160` 与「封顶档」组成阶梯（D-045）：`cap = min(origWidth, preset.maxWidth, 2560)`（默认 `maxWidth = 2560`，见 B-Q02）；取固定档中所有 `< cap` 的档，再以 `cap` 收尾，去重升序，**永不放大** |
| 格式 | 主 `webp` + `avif`；`jpeg` 仅在 `preset.legacyJpeg === true` 时生成（默认 `false`，见 B-Q03） |
| 命名 | `assets/<sha256 前 12 位>-<w>.<ext>`，**内容寻址**：图变了哈希就变，文件名随之变，缓存自然失效；不依赖时间戳或自增序号 |
| `srcset` 依据 | 由 `AssetArtifact.files[]` 的 `w` 列表生成，`sizes` 由预设给出；不得在模板里手写档位 |
| 原图 | **永不进入 `dist/`**；只保留 `originalPath` 引用（`data-model` §4），发布包体积与作者原片安全都靠这条 |
| 派生体积 | 每张图最多 4 档 × 2 格式；超出引用闭包的照片一张不生成（C3） |
| 哈希归一 | 派生图哈希取**编码后字节**（不是原图哈希），用于 `verify` 检测写入损坏 |

```text
页面引用 3 张图 × 3 档 × 2 格式 = 18 个文件
素材库另有 40 张未被任何页面引用 = 0 个文件       ← M06-R01
```

---

## 8. 链接、相对路径与 `basePath`

| 规则 | 说明 |
| --- | --- |
| 默认相对路径 | 页面内所有链接按**当前页深度**计算（`about/index.html` → `works/x/index.html`；`works/x/index.html` → `../../about/index.html`）。这样任何子路径部署都成立，不需要用户配置 |
| 可选绝对前缀 | `project.site.basePath`（如 `/portfolio`）存在时，改用 `<basePath>/...`；工具在构建时校验 `basePath` 以 `/` 开头且不以 `/` 结尾。字段在 `project.json`，**不是构建参数**（ADR-0016 / D-068） |
| 禁止混用 | 同一产物内不得一部分相对一部分绝对——`verify` 检查所有 `href`/`src` 是否符合同一策略 |
| 地址不参与路径推导 | 页面文件路径由 `address`（slug）决定，但**不许**从地址反推别的地址（C2）；父子关系只从 `Page.parentId` 来 |
| 外部链接 | 原样输出，加 `rel="noopener"`；不做重写 |

---

## 9. 旧地址页与撤下页（M06-R05）

| | 旧地址页 `moved-alias` | 撤下说明页 `withdrawn` |
| --- | --- | --- |
| 触发 | 页面/作品改了地址，旧地址仍需给提示 | 页面被撤下（不再公开） |
| 产物位置 | **旧 slug** 的 `<old-slug>/index.html` | **原位 slug** 的 `<slug>/index.html`（保留地址） |
| 内容 | 标题 + 「已移至新地址」+ 指向新地址的链接 + 小字说明 | 标题 + 「已撤下」说明，**没有去向按钮** |
| 自动跳转 | **禁止**（meta refresh / JS 跳转都不许） | 不适用 |
| `indexable` | `false`（不进 sitemap，加 `noindex`） | `false` |
| 是否进 manifest | 进，`kind: 'moved-alias'`，`id` 指向新页 | 进，`kind: 'withdrawn'`，`id` 指向被撤下页 |
| 重新公开 | 不需要重新生成旧地址页；发布时旧地址页从 `pages[]` 消失 | 重新公开后恢复为 `kind: 'page'`，地址不变 |
| 保留期限 | 至少保留到下一次发布；之后是否清理见 B-Q05 | 同左 |

两者的共同点是**都必须作为静态文件存在于产物里**（C7：没有服务器可以配 301/410），因此它们必须进 manifest，否则「产物里有什么」与「清单说有」会不一致。

**旧 slug 从哪来**（ADR-0016 / D-069）：不新增项目字段，读上一次产物 `dist/<locale>/site-manifest.json` 里**同 `id`** 的 `address`——与当前 `address` 不同才生成 `moved-alias`。首次构建、`dist` 被删、或没有上一版时可用的清单 → 不生成，也不报错。D-034 的「保留最近 2 次发布」靠**结转**上一次 manifest 里的 `moved-alias` 条目实现（它们自带旧地址），更早的不再结转。

**撤下的状态从哪来**（ADR-0016 / D-069）：`data-model.md` 的 `Page.withdrawn`（默认 `false`）；地址保留在 `project.addresses` 里（撤下 ≠ 该语言未发布此页）。恢复公开 = 置回 `false`，地址不变。

**删除页面的落点页与撤下作品的详情落点**（ADR-0038 §2.4 / ADR-0041 §2.1）：落点页共有两种触发——

| | 删除页面的落点页 | 撤下作品的详情落点 |
| --- | --- | --- |
| 触发 | 页面被删除（移入项目根 `.trash/`），实体已不在 `content/` | 作品 `withdrawn = true`（ADR-0041 §2.2，镜像页面撤下） |
| 产物位置 | 保留地址的 `<slug>/index.html`（地址条目按 ADR-0038 §2.4 保留） | 作品详情地址的 `<slug>/index.html`（地址保留） |
| 内容 | 标题 + 「已撤下」说明，**没有去向按钮**（复用 `withdrawn` 形态） | 同左 |
| 落点数据来源 | `.trash/manifest.json` 的 page 条目（标题取删除时记录的 `title`，空串回退 id）；清单在构建期由编排层读出后传入 compose | `content/works/<id>.md` 的 `withdrawn` 字段与标题 |
| 退化 | 回收区缺失、清单损坏或该页在本语言没有地址：**不生成、不报错**（ADR-0038 §2.4） | 无（字段在实体上，随内容走） |

两者都与撤下说明页同款约束：`indexable: false`、不进导航、不进 sitemap、进 manifest（`kind: 'withdrawn'`）、不做任何跳转。这是产物里允许出现的**新的页面形态**——`withdrawn` 产物不再以「实体存在于 `content/`」为前提。同址冲突时 `moved-alias`（地址变化场景）优先，删除落点让位（ADR-0041 §2.1）。

---

## 10. 发布清单与撤回

`publish-record.json`（只存在于正式产物根）：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `publishId` | `ulid` | 本次发布标识 |
| `buildId` | `ulid` | 对应 `site-manifest.buildId`，证明发的是哪次构建 |
| `publishedAt` | ISO 8601 | 发布时间（仅展示，不参与指纹） |
| `previousPublishId` | `ulid｜null` | 上一次发布（回滚指针） |
| `manifestDigest` | `sha256` | 整个 `site-manifest.json` 规范序列化后的摘要 |
| `blocking[]` | `{code, pageId, target, decision, origin}` | 逐件阻塞留档（M07-R08）：被排除的页面/作品、原因 code、**处置**（`decision`：排除 / 修复后重发）、**来源**（`origin`：`user` = 用户 `--exclude`，`rule` = 规则升级导致的逐件排除，ADR-0054 / D-193）。旧记录缺 `origin` 时按 `code === '' ? 'user' : 'rule'` 推断 |
| `excluded[]` | `{kind, id, code}` | **实际未进入本次产物的实体**（用户 `--exclude` 的 `code` 为空串；规则升级排除的写真 code，如只剩一张图且曾公开的组照，M04-R05 / ADR-0052）。**不带 `origin`**——「谁决定的」归 `blocking[]`，两处都写就是同一事实两处存放 |

**撤回**：撤回不是删除产物，而是用一次新发布覆盖（`previousPublishId` 指向被撤回的那次），并在 `blocking[]` 里记录撤回依据（引用影响清单）。产物文件本身由 `.trash/` 保留上一版，可与 `previousPublishId` 交叉核对。

**发布前置**：`publish` 必须校验 `site-manifest.sourceFingerprints` 与当前工作区一致，否则拒绝发布（不允许「拿旧构建发新内容」）。

---

## 11. 只读校验（`psb verify`）

| 检查 | 依据 | 不通过的含义 |
| --- | --- | --- |
| 清单 schema 合法 | `site-manifest.schemaVersion` + zod | 清单损坏或来自不兼容版本 |
| 目录名 = `locale` | manifest 字段 vs 路径 | 产物被手工移动/改名 |
| `pages[].path` 全部存在且 `sha256` 匹配 | `pages[].sha256` | 文件丢失、被编辑器改动、拷贝不完整 |
| `assets[].files[]` 全部存在且匹配 | 各自 `sha256` | 同上 |
| 所有 `href`/`src` 策略一致（相对 or `basePath`） | §8 | 部署到子路径会 404 |
| `moved-alias` 页无跳转、`withdrawn` 页无去向 | §9 | 违反 M06-R05 |
| `indexable=false` 的页面不在 `sitemap.xml` | §9 | sitemap 泄露撤下页 |
| 五 scope 摘要可重算 | §5 | 结论过期 / 产物与内容不匹配 |

`verify` **只读**：不写 `dist/`、不写 `.drafts/`、不跑 Git。

---

## 12. 反例清单（这样写就是错的）

| # | 反例 | 为什么错 | 正确做法 |
| --- | --- | --- | --- |
| 1 | 把原图拷进 `dist/` | 体积爆炸 + 原片流失 + 撤回后原图仍在 | 只放派生图；原图靠 `originalPath` 引用 |
| 2 | 用 `builtAt` 时间戳当指纹 | 每次构建指纹都变，结论永远过期；反之固定时间戳又永远不过期 | 指纹只取内容字节 + 模板 + 工具版本 |
| 3 | 预览就地改名转正 | 预览可能被外部进程改过，转正把不可信内容带上线 | 发布必须重新构建（§6） |
| 4 | manifest 不记模板版本/预设摘要 | 换模板后内容没变，结论不会失效，旧检查结论被当成新产物的结论 | `presetDigest` + `renderContractVersion`（§3） |
| 5 | 页面里写 `/assets/x.webp` 绝对路径 | 部署到 `/portfolio/` 立刻 404 | 相对路径或 `basePath`（§8） |
| 6 | 原地覆盖 `dist/<locale>/` | 中途失败留下半新半旧站点，引用互指 404 | staging + 两步 rename（§6） |
| 7 | 用文件名或自增序号当图片缓存键 | 同名不同图 ⇒ 浏览器用旧图；撤下后再传同名 ⇒ 缓存命中旧内容 | 内容寻址 `<sha12>-<w>`（§7） |
| 8 | 直接哈希源文件字节 | Windows CRLF 与 LF 混用会让同一内容产生两个指纹 | 先归一换行再哈希（§4.1） |
| 9 | 把撤下页放进 `sitemap.xml` | 搜索引擎会持续展示已撤下内容 | `indexable=false` 且不进 sitemap（§9） |
| 10 | 用「文件 mtime」判断过期 | 拷贝/checkout 会改 mtime，且不能跨机器 | 内容指纹（§4） |

---

## 13. 已关闭的待决项（2026-10-18 冻结）

| # | 问题 | 影响 | 我的倾向 |
| --- | --- | --- | --- |
| B-Q01（**已定：`<slug>/index.html`**，见 D-030） | 页面产物的落盘形态：`about.html` 还是 `about/index.html`？清单 `path` 字段已抽象掉差异，但工具链要定一种 | 托管兼容性、相对路径深度计算 | `<slug>/index.html`（无扩展名 URL 更稳，且子路径部署不需要 rewrite） |
| B-Q02（**已定：4 档、`maxWidth`=2560**，见 D-033） | 最高档位上限与档位数量（现定 4 档 + `maxWidth=2560`） | 构建时间、产物体积 | 先 4 档；`maxWidth` 进预设，由模板决定 |
| B-Q03（**已定：默认关**，见 D-033） | 是否默认生成 `legacyJpeg` | 产物体积 ×1.5、旧浏览器兼容 | 默认关；由预设开关（用户自己的学生作品集受众通常很新） |
| B-Q04 · 已定（技术默认） | `sitemap.xml` / `robots.txt` 是否进首版产物 | 产物完整性 vs 首版范围 | 进（成本极低，且撤下/旧地址的 `noindex` 需要它才有意义） |
| B-Q05（**已定：保留最近 2 次发布**，见 D-034） | 旧地址页与撤下页的保留期限与清理策略 | 产物长期膨胀、用户困惑 | 保留最近 2 次发布的地址；更早的清理由用户显式确认 |
| B-Q06 · 已定（技术默认） | `hreflang` 首版是否输出 | 跨语言 SEO、产物互引 | 输出（D-018 已产生多产物，交叉引用靠 id，成本低） |
| B-Q07 · 已定（技术默认） | `toolVersion` 取 semver 还是 git sha | 本地未发布构建没有 semver | semver + 本地构建附 `+g<sha>` 后缀（构建元数据不参与 semver 排序） |
| B-Q08 · 已定（技术默认） | `.preview/` 是否每次全量重建 | 预览速度 vs 一致性 | 全量重建（增量预览会让「预览与发布同构」这条保证出现裂缝） |
| B-Q09（**已定：不入 Git**，见 D-029） | `build-index.json` 是否入 Git | 多机协作、迁移 | 不入（可重建的派生数据，与 `data-model` P-4 一致） |

---

## 14. 冻结条件

1. B-Q01～B-Q09 全部有结论，或明确标注「首版不做，结构保留」。
2. §12 的 10 条反例中，至少 6 条有对应的自动化测试（`packages/compose/tests/manifest.test.ts`、`packages/media/tests/fingerprint.test.ts`）。
3. §4 的 `canonicalJson` / `scopeDigest` 两函数在 `packages/project-io` 有唯一实现（`sha256File` 归 `packages/media`；`scopeDigest` 只拥有拼接口径，哈希原语由调用方注入，见 ADR-0008），且 `packages/compose` 不另写一份。
4. `psb verify` 能在**故意破坏**的产物上报错：删一个 html、改一个字节、改掉 `basePath`、把 `moved-alias` 加上跳转。
5. 一个真实样本（`fixtures/normal`）构建出两个语言产物，两份 `site-manifest.json` 的 `locale` / `pages[].address` / `assets[]` 均符合 §3 的约束。

## 15. W16 增补：板块资源闭包与产物 v2（ADR-0061）

W16 不改变现有多语言、`basePath`、撤回、五类 fingerprint scope 和「旧合法产物不被失败构建覆盖」语义。产物新增的板块信息属于 v2 manifest 投影：记录默认 `styleFamily`（可为 `null`）、精确 block/variant 版本、适配器版本、页面依赖摘要和按页资源闭包。显式来源的族摘要进入页面模板指纹（D-273）。

ADR-0091 补齐板块站的本地正式发布。发布按板块构建重新生成正式语言目录，使用发布级检查。发布记录和该语言产物在同一次暂存及替换中写入。ZIP 仍收录正式语言目录中的文件。

按页只输出被引用的板块资源：作用域 CSS、实例需要的脚本、族字体和本地依赖进入现有静态资源目录并带内容摘要；不把 101 份 CSS、全部字体或原始设计档案塞进每个页面。相同 `{blockVersion, variantId, cssDigest, adapterVersion}` 且层叠等价的 CSS 可复用，实例特定变量和 ID 补充规则保持独立。

页面产物不得暴露项目绝对路径、原图路径、未登记远程 URL 或未绑定实体。照片/作品/合集变化按实际触达依赖使页面过期；未引用的板块变化不使页面重建，协议或适配器变化可使全部相关页面过期。旧 v1 产物继续按旧 manifest 只读检查，不把旧 `presetDigest` 改名假装成 `styleFamily`。

W16 的新字段必须先在本文件确定落位，再由实现同步 `site-manifest.json` 和构建清单；不得在 `compose`、`site-runtime`、Studio 各自发明一份资源闭包算法。

### 安全外部链接输出与导出检查（ADR-0093 / D-277）

1. 合法外部链接（`https://`、`http://`、`mailto:`、`tel:`）在产物内按 `resolveHref` 原样输出；`http://` 与 `https://` 链接附带 `rel="noopener noreferrer"` 与 `target="_blank"`。
2. 成品 HTML 引用检查（`scanHtmlReferences`）对合法 `https://`/`http://`/`mailto:`/`tel:` 按外链或特殊协议跳过，不发起任何网络请求；若成品中出现空白/控制字符注入或 `javascript:`、`vbscript:`、`data:`、`file:`、`blob:` 等未允许协议前缀，报出 `unsafe-external-url` finding 并阻止通过。

### 站点私有自定义板块指纹与脚本产物（ADR-0093 / D-280、D-281）

1. 页面使用的 `source: 'project'` 自定义板块文件（`blocks/<blockId>/<version>/block.json`、`index.html`、`style.css` 与可选 `script.mjs`）均以实际内容 SHA-256 纳入页面与站点 `templates` scope 指纹；修改自定义板块任一文件后，`computeBlockPageFreshness` 与 `verifyFormalFreshness` 均识别 `templates` 过期并触发重建。
2. 通过 AST 静态安全检查的 `script.mjs` 以 `'project-guarded'` 准入写入 `assets/<sha256>.mjs` 并由 `createEnhancementController` 引导加载；页面的 Content-Security-Policy 保持原严格策略不变。

### Render Contract v4 产物与严格 CSP（ADR-0096 / D-289～D-290）

1. **`SiteManifestV2.renderContractVersion`**：同时接受 `3` 与 `4`（`3 | 4`）；`compose` 的 `finalizeBlockManifest` 按快照真实契约版本写入并参与 `renderer` scope 指纹计算。
2. **全站主题样式与跨块转场外置资源**：全站主题令牌（`StyleFamily.tokens` + `SiteV2.theme` + `buttonKit` + 32 套 `.psb-lockup`）、静态接缝 CSS 与页面级三段式滚动转场脚本均按内容摘要落盘为独立静态 `.css` 与 `.mjs` 文件（仅当页面至少存在一个 `scrollTransition !== 'none'` 的板块时才输出 `scroll-transitions.mjs`）。
3. **零 `'unsafe-inline'` CSP 守卫**：绝不向页面注入内联 `<script>` 或 `<style>` 标签；静态块根 `style="..."` 内联属性全部哈希计入 `style-src-attr 'unsafe-hashes' ...`，运行时转场进度仅通过 CSSOM 样式属性更新，保持 `default-src 'none'; img-src 'self'; font-src 'self'; style-src-elem 'self'; script-src 'self'; connect-src 'none'` 严格策略不被放宽。

### 自托管可选外置发布挂载层 `PSB_WEB_ROOT`（ADR-0097 / D-292）

在个人自托管服务器模式（`runtimeMode: 'server'`）下，`<project>/dist/<locale>/` 的目录结构、`site-manifest.json`、`publish-record.json`、五 scope 指纹与本地导出 `POST /api/export` 检验不变量**全部保持不变**；在此之上可选启用面向反向代理（Nginx/Caddy）的服务器外置发布挂载层 `PSB_WEB_ROOT`：

1. **三段式原子目录发布**：`runPublish` 完成检查与构建至 `<project>/dist/<locale>/` 后，服务器同步器将正式静态产物复制到同一文件系统挂载卷下的 `PSB_WEB_ROOT/releases/.staging-<publishId>/` 并核验核心文件完整性，重命名为 `releases/<publishId>/`，最后通过同卷原子符号链接替换（`symlink` + `rename`）将 `PSB_WEB_ROOT/current` 指向新版本，避免覆写撕裂窗口。
2. **保留最近 `K` 版与瞬间回退**：默认保留最近 **`K = 3`** 个已上线版本（可由 `PSB_KEEP_RELEASES` 配置）；超出 `K` 版的更早版本目录在切换成功后清理，支持通过 `POST /api/publish/rollback` 在历史保留版本间原子切换。
3. **只读静态托管**：反向代理仅只读挂载 `PSB_WEB_ROOT/current` 对公网提供 `/` 访问，不直接读取项目工作区 `.preview/` 或 `assets/originals/`。

### 开箱即部署静态 ZIP 根布局（ADR-0105 / D-306）

磁盘上的 `<project>/dist/<locale>/` 目录结构、清单校验与新鲜度门控保持完全不变；`psb export` 与 `POST /api/export` 在生成静态 ZIP 时根据语言数量输出可直接上传静态托管的根布局：

1. **单语言扁平布局**（`formal.locales.length === 1 && project.site.locales.length === 1`）：将唯一正式语言目录 `dist/<locale>/` 的全部条目直接平铺至 ZIP 根目录（根含 `index.html`、`assets/`、`site-manifest.json` 等），并自动补齐 `.nojekyll`（空文件）与 Cloudflare Pages `_headers`（HTML `no-cache`，`/assets/*` `public, max-age=31536000, immutable`）。
2. **多语言根入口布局**（多语言站点，或配置了多语言但仅构建了部分正式语言）：保留按 `project.site.locales` 排序的 `<locale>/` 子目录，并在 ZIP 根目录补齐：
   - `index.html`：轻量零脚本语言引导页（`<meta http-equiv="refresh" content="0; url=./<defaultLocale>/index.html">`，`defaultLocale` 在 `sourceLocale` 已正式构建时取 `sourceLocale`，否则取第一门已构建正式语言；采用精确计算 `<style>` SHA-256 的 `style-src-elem 'sha256-...'` 严格 CSP，零 `'unsafe-inline'`、零 `<script>`，并提供各语言画廊直达按钮）；
   - `.nojekyll`（空文件）；
   - `_headers`（HTML `no-cache`，`/:locale/assets/*` `public, max-age=31536000, immutable`；遵循 Cloudflare Pages 每条规则最多一个 `*` 的语法约束）。
3. **非覆写保护**：若正式产物根层已存在同名 `.nojekyll`、`_headers` 或多语根 `index.html`，导出脚手架保持原文件不变。
