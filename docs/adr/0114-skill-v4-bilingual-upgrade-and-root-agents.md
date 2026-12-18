---
title: ADR-0114 19 套双语建站技能卡 v4 升级与站点根目录 AGENTS.md 出厂注入
summary: 将终端用户站点技能卡全面升级为 19 对中英双语 v4（新增 psb-deploy 与 psb-prototype，清除 C2 水印、D1-D2 自动 EXIF 与 v2 换风格等过时否定表述，纳入协作冲突保护锁与三级安全把关），并在 psb init 幂等写入站点根目录 AGENTS.md。
status: accepted
updated: 2026-12-18
sources:
  - docs/ARCHITECTURE.md
---

# ADR-0114：19 套双语建站技能卡 v4 升级与站点根目录 AGENTS.md 出厂注入（D-315）

- 状态：accepted
- 日期：2026-12-18
- 决策编号：D-315

## 背景

1. **旧版技能卡与已落地能力严重脱节**：随着 C2 无损水印/EXIF 底框/防盗保护（ADR-0102）、D1–D2 自动 EXIF 提取/无损 90° 旋转/构图焦点/双格式灯箱（ADR-0104）、四态语言切换器与开箱即部署导出（ADR-0105）、桌面端三平台同步（ADR-0106）以及三层渐进式换风格（ADR-0107）落地，既有 17 套 `.agents/skills/psb-*` 技能卡中仍存在若干过时限制与错误指引：
   - `psb-protect` 仍声称“当前版本尚未内置自动生成可见水印或隐形水印的功能”；
   - `psb-detail` 仍声称“当前版本尚未内置自动从照片文件读取相机 EXIF 参数的功能”；
   - `psb-skin` 与 `psb-compose` 缺少 v2 `style-swap`、组合配方（`compositions`）、`localeSwitcher` 与四层板块检索说明；
   - `psb-site` 仍引用并不存在的 Studio 按钮「结束并保存」（"End & Save"），也未纳入人机协作冲突保护锁与三级安全把关策略。
2. **缺少部署与交互原型专用技能卡**：上线前体检（`psb deploy-check`）、无密钥发版档案与多平台同步需要独立清晰的 `psb-deploy`；交互原型草稿与《交互原型画稿指南》需要独立的 `psb-prototype` 与 `psb-custom-block` 形成「原型草稿 → 静态审计 → 正式落盘」闭环。
3. **初始化站点缺少统一根目录 AI 入口**：编码智能体打开用户摄影站点文件夹时，除了 `.agents/skills/`，还需要在站点根目录拿到一份简明、无本机硬编码路径、强调 `assets/originals/` 只读与零 GPS/零密钥的 `AGENTS.md`。

## 决策

### 一、19 对中英双语技能卡 v4 升级（`.agents/skills/psb-*/SKILL.md` & `SKILL.en.md`）

1. **全量刷新既有 17 对双语技能卡至 `version: 4`**：
   - `psb-site`：移除虚构的 Studio「结束并保存」按钮说法；明确人机协作冲突保护流程（`psb_session_control` `begin` / `psb session begin` → Studio 进入「AI 锁定中」只读态并拦截写请求 → 过检后 `psb_session_control` `end` / `psb session end` 提交并释放 `.lock`），以及 `.studio/ai-policy.json` 三级安全把关策略（`直接生效` / `分级把关` / `全部暂存`）与 `.studio/TASTE.md`、`.studio/ai-focus.json` 只读上下文；路由表覆盖全部 18 张任务卡。
   - `psb-protect`：如实说明内建无损 `settings.mediaProtection`（可见文字/PNG 徽标水印、非 GPS 相机 EXIF 画廊底框、严格 `script-src 'self'` 访客防右键/禁拖拽脚本），守住 `assets/originals/` 100% 只读与不提供隐形盲水印的真实边界。
   - `psb-detail`：如实说明导入/重扫自动提取 `Asset.exif`（含 HEIC 与 8 种相机 RAW，严格剥离 GPS 经纬度）+ `params` 手工补充（适用于无 EXIF 的胶片扫描）双轨，以及 `AVIF + WebP` 双格式、`ambientColors` 与全屏灯箱。
   - `psb-skin`、`psb-compose`、`psb-home`、`psb-frame`、`psb-curate`、`psb-new`、`psb-organize`、`psb-copy`、`psb-mobile`、`psb-plan`、`psb-audit`、`psb-fix`、`psb-publish`、`psb-custom-block`：全面对齐 v2 `style-swap`、官方组合配方、四态 `localeSwitcher`、4 层板块发现、联系表选片、无损旋转与构图焦点、安全把关提案以及「绝不将旧 `psb link set --page --modules` 用于 v2 页面」的命令边界。
2. **新增 2 对双语技能卡**：
   - `psb-deploy`（`SKILL.md` + `SKILL.en.md`）：覆盖 `psb verify` → `psb deploy-check`（1,000 文件 / 25 MiB 上限、`_headers`、`.nojekyll`、`basePath`）→ `psb export --out` 开箱即用 ZIP 或桌面端 `safeStorage` 三平台增量同步指引 → 公网只读巡检与 `.studio/deployments.json` 无密钥档案，严守永不触碰凭证红线。
   - `psb-prototype`（`SKILL.md` + `SKILL.en.md`，《交互原型画稿指南》）：规定消费全站 `--psb-*` 主题令牌、仅用系统字体、使用 `{{text.*}}` 与 `data-slot` 声明式插槽、静态退化优先（Zero-JS 可读），以及单文件 `<= 32 KB` 且严格不含 `innerHTML`/联网/存储/`eval`/动态全局逃逸的 `init({ root, inputs, params, signal, reducedMotion })` 规范；通过 MCP `psb_custom_block_studio` 审计后交 `psb-custom-block` 正式落盘。
3. **命令文档门禁对齐**：所有在 `SKILL.md` 中以反引号书写的 `` `psb ...` `` 命令严格对应 `packages/skill-cli/src/args.ts` 现行注册命令与参数，不写入未实现 CLI 子命令的反引号示例。

### 二、`psb init` 幂等写入站点根目录 `AGENTS.md`

1. 在 `packages/skill-cli/src/commands/init.ts` 中新增 `writeRootAgents(root, trace)`：在首次初始化站点骨架时写出简洁的根目录 `AGENTS.md` 并纳入 `trace.written`（由 `commitInitial` 随首笔历史提交，失败时随回滚清理）。
2. **严格幂等**：若目标目录已存在 `AGENTS.md` 或已有合法 `v2` `project.json`，绝不覆写既有文件内容；不新增未授权 CLI 参数，不改动 `args.ts`。
3. **内容约束**：仅包含相对站点当前工作目录的命令示例（如 `psb check --root .`、`psb build --root . --preview`、`psb verify --root .`、`psb deploy-check --root .`、`psb mcp --root .`），绝不硬编码本机路径，显式禁止写入 `assets/originals/` 与任何 GPS/密钥信息。

### 三、出厂包重新生成

运行 `pnpm skills:gen` 将 19 份 `SKILL.md` 与 `skillCount: 19` 摘要同步生成至 `packages/skill-cli/src/skills.generated.ts` 与 `.agents/_shared/version.json`。

## 影响与权衡

- **无 `args.ts` 与冻结表格碰撞**：未改动 `packages/skill-cli/src/args.ts` 及 `docs/specs/skill-commands.md` 受 `check-skill-commands.mjs` 校验的表格，保证并行分支汇流零冲突。
- **既有站点兼容性**：既有用户站点若手动修改过根目录 `AGENTS.md` 或 `.agents/skills/`，`psb init` 二次执行均保持 `noop` 且绝不覆盖；新初始化站点开箱即具备完整 19 套技能卡与根 `AGENTS.md`。
- **总控汇流同步事项**：本分支按并行约定不直接修改 `docs/ARCHITECTURE.md`（`D-315` 登记）与 `docs/README.md`，交由 `Wave 1-Merge` 统一刷新。
