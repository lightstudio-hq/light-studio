[English](README.md) | [简体中文](README.zh-CN.md) | [公开路线图](https://github.com/lightstudio-hq/light-studio/issues/84)

<p align="center">
  <img src=".github/assets/banner-zh.png" alt="Light Studio（光影工坊）横幅" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-d4b275?style=flat-square" alt="License: AGPL-3.0" /></a>
  <a href=".node-version"><img src="https://img.shields.io/badge/Node-24%20LTS-3c873a?style=flat-square" alt="Node 24 LTS" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/pnpm-12-f69220?style=flat-square" alt="pnpm 12" /></a>
  <a href="apps/site-runtime/style-families"><img src="https://img.shields.io/badge/Blocks-597%20%C2%B7%20616%20Variants-1f6feb?style=flat-square" alt="Blocks 597 · 616 Variants" /></a>
  <a href="packages/i18n"><img src="https://img.shields.io/badge/i18n-zh--CN%20%7C%20zh--TW%20%7C%20en%20%7C%20ja-6e7681?style=flat-square" alt="i18n zh-CN | zh-TW | en | ja" /></a>
  <a href="https://github.com/lightstudio-hq/light-studio/issues/84"><img src="https://img.shields.io/badge/Roadmap-v0.2--v0.3-1d76db?style=flat-square" alt="Public Roadmap v0.2–v0.3" /></a>
</p>

**Light Studio（光影工坊）** 是面向摄影师的**本地优先、Git 留痕、零外网依赖静态作品集建站工具**：照片原件始终留在你自己的目录里，通过桌面端 / 自托管 Web Studio 可视化编排或配合 `psb` 命令行让你的 AI 编程助手协作维护，最终导出可托管到任意静态空间的纯静态网站。

---

## 为什么选择 Light Studio（光影工坊）

摄影师想做一个真正属于自己的作品集网站，往往会遇到三道坎：现成 SaaS 平台按月绑定、换平台就丢排版；自己从头写代码越维护越乱；让 AI 一次性生成的页面没有结构约束、改两轮就失控。

Light Studio（光影工坊）把「照片管理—内容编排—分级校验—静态导出」收进同一条可验证的本地工程流水线：

- **本地原件导入与相机 RAW 快解**：支持 JPEG、PNG、WebP、TIFF、苹果 **HEIC/HEIF**（内置 `libheif-js` 完整解码），以及 **8 种主流相机 RAW 格式**（`.dng`、`.cr2`、`.cr3`、`.nef`、`.arw`、`.raf`、`.orf`、`.rw2` 原片留档 + 提取内嵌高清预览快速派生），按 SHA-256 指纹自动去重。
- **默认隐私防线（EXIF GPS 严格剥离）**：EXIF 读取（`exifr`）强制关闭 GPS 解析（`gps: false`）并写入 `location: null`，派生 WebP/AVIF 默认剥离原片 EXIF 元数据——经纬度绝不会进入公开网站产物。
- **零外网依赖静态导出与严格 CSP**：按语言独立输出 `dist/<locale>/` 自包含静态站，无外链字体、无第三方追踪、严格遵守 `script-src 'self'`（零 `'unsafe-inline'`）；Three.js（r170）随离线运行时打入，且**仅在页面包含就绪 3D 板块时按需输出**。
- **非破坏式排版切换与站点私有自定义板块**：随时切换板块变体、40 套全站按钮、32 套章头样式与 5 维度全站主题，或按规范在站点 `blocks/<板块名>/<版本>/` 下编写经 AST 安全检查的自定义板块，不丢作品、文字与既有 URL。

> **照片原件归属与 `.tar.gz` 备份 / 恢复提示**
>
> 你的照片原片保存在本地站点的 `assets/originals/` 目录（默认不进入 Git 历史，也**永远不会**被打包进公开导出的 `dist/` 目录）。站点正式内容与版本历史存放在 `project.json`、`content/`、`blocks/`、`compositions/`、`migrations/`、`.agents/` 与 `.git/` 中。需要在桌面端（Windows / macOS）与个人服务器之间迁移或完整归档时，请使用 **整站 `.tar.gz` 归档与 3 步分片恢复**（`POST /api/backup/archive` 与 `/api/backup/restore/*`），一次性打包或无损恢复 `project.json`、`.gitignore`、`.gitattributes`、`AGENTS.md`、`content/`、`assets/originals/`、`blocks/`、`compositions/`、`migrations/`、`.agents/` 与可选 `.git/`。

---

## 现行风格族与主线状态

| 风格族 | 当前状态 | 板块与变体数量 | 官方组合 | 说明 |
| --- | --- | --- | --- | --- |
| `swiss-editorial`（瑞士编辑风） | **正式生产入库** | **270 块 / 279 变体**（含 `S1`–`S9` 扩充） | 6 套官方组合 | 纸白细线秩序、杂志刊物目录、双拼对照与编年画册 |
| `soft-minimal`（柔弧极简风） | **正式生产入库** | **327 块 / 337 变体**（含 `M1`–`M10` 扩充） | 6 套官方组合 | 暖白留白、柔弧卡片、不裁切原比例展陈与光桌看片 |
| **正式库合计** | **2 套正式风格族** | **597 块官方板块 · 616 组变体** | **12 套组合 · 5 套整站搭配 + `blank`** | **40** 套全站按钮 · **32** 套章头样式 · **4 语**（`zh-CN` / `zh-TW` / `en` / `ja`） |

- **官方风格族定位**：Light Studio 专注长期维护现有两套正式风格族（`swiss-editorial` 与 `soft-minimal`），暂不计划推出第三套官方风格族或额外扩充官方板块变体。个性化视觉与排版扩展统一交给站点私有自定义板块（`blocks/<板块名>/<版本>/`）以及规划中的便携自定义板块包（[`#77`](https://github.com/lightstudio-hq/light-studio/issues/77)）与离线自定义字体（[`#78`](https://github.com/lightstudio-hq/light-studio/issues/78)），详见[公开路线图（`#84`）](https://github.com/lightstudio-hq/light-studio/issues/84)。
- 现行官方整站起步搭配（**5 套官方搭配 + `blank` 空白站**）：`swiss-editorial-portfolio`（默认推荐）、`soft-minimal-gallery`、`darkroom-narrative`、`swiss-exhibition-chronicle`、`soft-minimal-monograph`，以及 `blank`。
- 初代 `folio-paper`、`folio-gallery`、9 套 `v1` 旧模板、`photography-portfolio` 与 `v1 → v2` 迁移通道已按 [`ADR-0101`](docs/adr/0101-retire-v1-templates-and-folio-families.md)（`D-302`）正式退役；既有 `v1` 项目继续保留只读兼容加载能力。

---

## 视觉实拍展示

### 1. 本地可视化工作台（`apps/studio`）

| 中文工作台三栏编排与变体/参数检查器 | 暗室主题板块实时可交互预览弹窗 |
| --- | --- |
| ![中文工作台实拍](.github/assets/studio-workbench-zh.png) | ![暗室实时预览弹窗实拍](.github/assets/studio-preview-modal.png) |
| *左栏支持跨风格、大类与细分品类检索（全库 597 块官方板块，首页编辑态自动筛选当前页面可用的 515 块）；中栏实时画布；右栏检查器支持变体切换、预览图、版式参数与内容绑定。* | *零写盘单块实时可交互预览弹窗，支持深浅底色与 `1200` / `390` 双视口即时切换（图中展示斜线光幕切镜前后对比板块）。* |

### 2. 正式静态站导出实拍（`swiss-editorial` 与 `soft-minimal`）

| 瑞士编辑风（`swiss-editorial`） | 柔弧极简风（`soft-minimal`） |
| --- | --- |
| ![瑞士编辑风导出实拍](.github/assets/style-swiss-editorial.png) | ![柔弧极简风导出实拍](.github/assets/style-soft-minimal.png) |
| *纸白细线双联主图开场、完整器材 EXIF 注脚与无裁切画册目录展板，完全零外链离线静态导出。* | *左侧编号导览轨配宽幅放映台、大面积暖白留白与无裁切原比例展陈，支持原生四语（示例为日文 `ja`）导出。* |

---

## 三条快速开始路径

### 路径 1：桌面应用 — Windows 与 macOS（`apps/desktop`）

- **普通摄影师直接下载安装包（零命令行、免装 Node.js）**：前往 **GitHub Releases** 直接下载：
  - **Windows（`x64`）**：`LightStudio-<版本>-x64.exe`（安装版）或 `LightStudio-<版本>-x64-portable.exe`（免安装便携版），内置随包 MinGit 与离线运行时，双击即可管理照片并生成静态网站。
  - **macOS（`arm64` Apple Silicon / `x64` Intel）**：`LightStudio-<版本>-arm64.dmg` / `.zip` 或 `LightStudio-<版本>-x64.dmg` / `.zip`（未公证构建，使用系统 Git / Xcode Command Line Tools，内置离线 Three.js 运行时）。
- **开发者从源码启动与打包**：

```bash
corepack enable
pnpm install
pnpm desktop
# 或打包本地 Windows / macOS 安装产物至 apps/desktop/release/：
pnpm package
```

### 路径 2：个人服务器自托管工作台（`PSB_RUNTIME_MODE=server`）

将同一套无头内核与 Studio 界面（`/admin/` + `/api/*`）部署在 Nginx（`deploy/docker-compose.yml`）或 Caddy 自动 HTTPS（`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile.example`）反向代理之后（详见 [`ADR-0097`](docs/adr/0097-self-hosted-single-admin-mode.md)）：

- **冷启动空目录设密向导**：以 `PSB_RUNTIME_MODE=server` 配合引导口令 `PSB_SETUP_CODE` 启动空目录后，直接在浏览器完成管理员设密与选配方建站。
- **3 步分片 `.tar.gz` 备份与恢复**：随时下载完整站点 `.tar.gz` 归档，或在界面按 4 MB 分片（按 1024 进制计算）流式上传恢复整站（含原片与 Git 历史），后台自动补齐派生图。
- **`PSB_WEB_ROOT` 原子发布与版本回退**：正式构建校验通过后通过原子符号链接切换上线，默认保留最近 **`K = 3`** 版，支持秒级回退。
- **受保护远程 HTTP MCP（`/api/mcp`）**：除本地 stdio `psb mcp` 外，自托管服务器模式支持通过远程 HTTP JSON-RPC `/api/mcp` 接入外部 AI 助手，配备分级 Bearer 访问令牌（只读/读写权限、有效期）、限流防暴破与脱敏审计日志（见 [`ADR-0115`](docs/adr/0115-remote-mcp-security-hardening-and-token-governance.md)）。

### 路径 3：源码命令行、30 秒体验沙盒与 AI 协作（`psb` + `.agents/skills/`）

可以直接一键拉起内置 8 张样片的 30 秒沙盒站，或对着仓库外的**空目录**初始化独立摄影站点（切勿将本工具仓库根目录当作站点）：

```bash
corepack enable
pnpm install

# 30 秒一键体验沙盒（自动带 8 张真实样片初始化至 tests/.tmp/demo-site）：
pnpm demo:prepare --reset

# 或手动初始化空白 v2 站点（也可追加 --site-template swiss-editorial-portfolio）：
pnpm psb init --root /空目录的绝对路径/my-site --name "我的作品集"
# 可选：建站同时导入首批照片（支持 JPEG/PNG/WebP/TIFF/HEIC/8 种 RAW）：
pnpm psb init --root /空目录的绝对路径/my-site --name "我的作品集" --assets /照片目录

# 用本地 Studio 打开该站点：
pnpm studio --project /空目录的绝对路径/my-site
```

- `psb init` 会向 `<站点>/.agents/skills/` 写入 **19 份摄影师建站指南**（`psb-site` 总规矩 + 18 张任务卡，均带中文 `SKILL.md` 与英文 `SKILL.en.md` 双版），让 AI 助手严格通过结构化 `psb` 命令与 `.lock` 会话锁安全协作。
- 需要定制官方之外的专属交互或版式时，按 [`.agents/skills/psb-custom-block/SKILL.md`](.agents/skills/psb-custom-block/SKILL.md) 放入 `<站点>/blocks/<板块名>/<版本>/`，自动享 CSS 作用域隔离与 `script.mjs` AST 安全围栏。

---

## Monorepo 分层架构与包边界门禁

```text
apps/
  desktop/          # Windows & macOS（arm64/x64）Electron 桌面壳（本机内核 + Studio + Windows MinGit）
  studio/           # Web Studio 服务端与 React 界面（桌面端与 PSB_RUNTIME_MODE=server 共用）
  site-runtime/     # 静态站运行时、离线 Three.js r170 与 style-families/（597 块官方板块）
packages/           # 13 个纯 ESM 内核与复用包：
  core-schema       # L0：Zod 数据契约、基础类型与 62 条诊断形状（仅依赖 zod）
  ui-tokens         # L0：CSS 设计令牌与断点常量
  i18n              # L0+：四语词典（zh-CN / zh-TW / en / ja）与 BCP-47 回落
  media             # L1：sharp 派生、libheif-js HEIC 解码、8 种 RAW 快解、EXIF 脱敏（gps: false）
  project-io        # L2：v2 读写与 v1 只读兼容、原子写、.lock、.trash、canonicalJson
  git-service       # L2：串行化 Git 提交与仓库守卫
  templates         # L3：风格族/官方板块/自定义板块加载、CSS 与 AST 脚本安全校验、主题目录
  checks            # L4：12 条纯函数检查规则（CHK-01..CHK-12）
  validation        # L5：输入快照编排与分级检查执行器
  compose           # L6：引用闭包计算、绑定解析、5 scope 指纹与站点清单装配
  site-runtime      # L7：板块 SSR 渲染、严格 CSP 与外置静态 CSS/JS 装配
  skill-cli         # L8：无头 `psb` 命令行（12 个顶级命令：18 条创作与导出 + `session` + `deploy-check`/`mcp`/`proto`）
  ui-kit            # L9：Base UI + TanStack 工作台基础组件（只依赖 ui-tokens）
```

包边界由 `pnpm check`（含 `deps:check`）自动守门：`packages/*` 严禁 import `apps/*`；`site-runtime` 严禁 import `studio`；`ui-kit` / `ui-tokens` 严禁依赖业务包；`core-schema` 除 `zod` 外零运行时依赖。

---

## 完整双语文档导航

| 类别 | 英文版（English） | 简体中文版（原稿 / 权威） |
| --- | --- | --- |
| 项目总览 | [README.md](README.md) | [README.zh-CN.md](README.zh-CN.md) |
| 贡献指南 | [CONTRIBUTING.md](CONTRIBUTING.md) | [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md) |
| 规格索引（`G-01`–`G-12`） | [docs/specs/README.en.md](docs/specs/README.en.md) | [docs/specs/README.md](docs/specs/README.md) |
| 数据模型（`G-01`） | [docs/specs/data-model.en.md](docs/specs/data-model.en.md) | [docs/specs/data-model.md](docs/specs/data-model.md) |
| 用户项目目录契约（`G-02`） | [docs/specs/project-layout.en.md](docs/specs/project-layout.en.md) | [docs/specs/project-layout.md](docs/specs/project-layout.md) |
| 构建产物与指纹（`G-08`） | [docs/specs/build-output.en.md](docs/specs/build-output.en.md) | [docs/specs/build-output.md](docs/specs/build-output.md) |
| 诊断 code 表（`G-03`） | [docs/specs/diagnostics.en.md](docs/specs/diagnostics.en.md) | [docs/specs/diagnostics.md](docs/specs/diagnostics.md) |
| 分级检查规则（`G-04`） | [docs/specs/checks.en.md](docs/specs/checks.en.md) | [docs/specs/checks.md](docs/specs/checks.md) |
| 模板与板块契约（`G-05`） | [docs/specs/template-contract.en.md](docs/specs/template-contract.en.md) | [docs/specs/template-contract.md](docs/specs/template-contract.md) |
| Skill 命令规范（`G-06`） | [docs/specs/skill-commands.en.md](docs/specs/skill-commands.en.md) | [docs/specs/skill-commands.md](docs/specs/skill-commands.md) |
| 性能预算（`G-12`） | [docs/specs/performance.en.md](docs/specs/performance.en.md) | [docs/specs/performance.md](docs/specs/performance.md) |
| 摄影师建站指南（19 份） | [psb-site](.agents/skills/psb-site/SKILL.en.md) · [psb-custom-block](.agents/skills/psb-custom-block/SKILL.en.md) · [psb-audit](.agents/skills/psb-audit/SKILL.en.md) | [psb-site](.agents/skills/psb-site/SKILL.md) · [psb-custom-block](.agents/skills/psb-custom-block/SKILL.md) · [psb-audit](.agents/skills/psb-audit/SKILL.md) |
| 架构与包边界（`G-07`） | — | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/architecture/packages.md](docs/architecture/packages.md) · [docs/architecture/studio-http.md](docs/architecture/studio-http.md) |
| 工具链、测试与路线图 | — | [docs/dev/toolchain.md](docs/dev/toolchain.md) · [docs/dev/testing.md](docs/dev/testing.md) · [docs/ROADMAP.md](docs/ROADMAP.md) |
| 治理、安全与行为准则 | [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | [GOVERNANCE.md](GOVERNANCE.md) · [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |

> **19 份摄影师建站指南全清单**（`.agents/skills/`）：
> `psb-site`（[中文](.agents/skills/psb-site/SKILL.md) / [EN](.agents/skills/psb-site/SKILL.en.md)）· `psb-plan`（[中文](.agents/skills/psb-plan/SKILL.md) / [EN](.agents/skills/psb-plan/SKILL.en.md)）· `psb-curate`（[中文](.agents/skills/psb-curate/SKILL.md) / [EN](.agents/skills/psb-curate/SKILL.en.md)）· `psb-new`（[中文](.agents/skills/psb-new/SKILL.md) / [EN](.agents/skills/psb-new/SKILL.en.md)）· `psb-organize`（[中文](.agents/skills/psb-organize/SKILL.md) / [EN](.agents/skills/psb-organize/SKILL.en.md)）· `psb-compose`（[中文](.agents/skills/psb-compose/SKILL.md) / [EN](.agents/skills/psb-compose/SKILL.en.md)）· `psb-copy`（[中文](.agents/skills/psb-copy/SKILL.md) / [EN](.agents/skills/psb-copy/SKILL.en.md)）· `psb-home`（[中文](.agents/skills/psb-home/SKILL.md) / [EN](.agents/skills/psb-home/SKILL.en.md)）· `psb-detail`（[中文](.agents/skills/psb-detail/SKILL.md) / [EN](.agents/skills/psb-detail/SKILL.en.md)）· `psb-mobile`（[中文](.agents/skills/psb-mobile/SKILL.md) / [EN](.agents/skills/psb-mobile/SKILL.en.md)）· `psb-skin`（[中文](.agents/skills/psb-skin/SKILL.md) / [EN](.agents/skills/psb-skin/SKILL.en.md)）· `psb-custom-block`（[中文](.agents/skills/psb-custom-block/SKILL.md) / [EN](.agents/skills/psb-custom-block/SKILL.en.md)）· `psb-prototype`（[中文](.agents/skills/psb-prototype/SKILL.md) / [EN](.agents/skills/psb-prototype/SKILL.en.md)）· `psb-protect`（[中文](.agents/skills/psb-protect/SKILL.md) / [EN](.agents/skills/psb-protect/SKILL.en.md)）· `psb-frame`（[中文](.agents/skills/psb-frame/SKILL.md) / [EN](.agents/skills/psb-frame/SKILL.en.md)）· `psb-audit`（[中文](.agents/skills/psb-audit/SKILL.md) / [EN](.agents/skills/psb-audit/SKILL.en.md)）· `psb-fix`（[中文](.agents/skills/psb-fix/SKILL.md) / [EN](.agents/skills/psb-fix/SKILL.en.md)）· `psb-publish`（[中文](.agents/skills/psb-publish/SKILL.md) / [EN](.agents/skills/psb-publish/SKILL.en.md)）· `psb-deploy`（[中文](.agents/skills/psb-deploy/SKILL.md) / [EN](.agents/skills/psb-deploy/SKILL.en.md)）

---

## 协议、CLA 与协作规范

- **开源协议**：本项目以 **AGPL-3.0** 发布（见 [LICENSE](LICENSE) 与 `D-016`）；分发修改版或作为网络服务对外提供时，须同样以 AGPL-3.0 开源。
- **轻量 CLA**：外部贡献适用 [GOVERNANCE.md](GOVERNANCE.md) §3 定义的轻量级贡献者许可协议（首次提交 PR 时按 [.github/pull_request_template.md](.github/pull_request_template.md) 勾选确认即可，不拿走著作权，仅保留未来商业双许可的可能）。
- **协作与安全渠道**：开发门禁与 PR 流程见 [CONTRIBUTING.zh-CN.md](CONTRIBUTING.zh-CN.md)（必跑 `pnpm check`、`pnpm docs:check`、`pnpm docs:bilingual:check`），社区准则见 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)，安全漏洞请通过 [SECURITY.md](SECURITY.md) 私密上报。
