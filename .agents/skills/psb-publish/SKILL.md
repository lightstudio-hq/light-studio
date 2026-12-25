---
name: psb-publish
description: "Run publish-level verification, build and publish local dist/<locale>/ outputs, and verify key pages without modifying content. 用户说“本地构建发布”“跑发布检查”“生成正式产物”时用。"
version: 4
---
**What** — run `psb verify`, build, and formally publish `dist/<locale>/` outputs on disk.
**When** — the user says publish, build formal output, or check that formal `dist/` artifacts didn't break.
**Stop at** — content changes (other cards first), deploy ZIP / live platform sync (`psb-deploy`), or hosting credentials.
**Hands to** — `psb-fix` if `psb verify` fails, `psb-deploy` for ZIP export / deploy-check / live sync, `psb-audit` for full acceptance.

# 构建与本地发布

## 什么时候用我
- 「跑一下发布检查并构建正式产物。」
- 「发布到本地正式目录吧。」
- 「发布完了帮我确认首页和详情页没坏。」
- "Verify, build, and publish the formal site output."

## 我怎么干
1. **正式构建与发布**：
   - 若尚未生成正式产物 `dist/<locale>/`，先运行 `psb build` 与 `psb publish` 生成产物（参数查 `psb --help`）；若已有旧产物也可先跑 `psb verify` 确认阻塞项，不过先交 `psb-fix`。
   - MCP 场景下可调 `psb_build_or_publish`（`mode: "build"` / `"publish"`）。
   - 仅更新文字或常规配置时，构建指纹会复用未变更派生图；新增作品/保护/旋转变更时自动重算对应派生与 `AVIF + WebP` 产物。
2. **发布级校验**：生成正式产物后再运行 `psb verify`（等价 `psb check --level publish`）确认发布级检查全部通过；报错先交 `psb-fix`。
3. **发布后本地抽查**：确认正式产物 `dist/<locale>/` 里的首页、一个作品详情页、手机宽度与图片加载正常。
4. **交接部署（如要上线公网）**：正式产物就绪后，如需导出开箱即用 ZIP、检查平台限制或巡检线上网址，交给 `psb-deploy`。

## 我不干什么
- 不改内容（→ `psb-copy` / `psb-home`）、不修报错（→ `psb-fix`）。
- 不直接处理 ZIP 打包/公网巡检/部署档案（→ `psb-deploy`），永不触碰托管平台密钥。

## 收工前
- 抽查通过后再说“正式产物已发布”；若用户还要导出上线包或巡检公网地址，顺手提示可继续 `psb-deploy`。
- 最后一句人话：「本地发布完成，首页与详情页正式产物均正常，如需导出上线包或体检可继续走部署。」
