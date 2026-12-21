---
name: psb-site
description: "Ground rules for every PSB site task. 摄影站点的总规矩：进门先读，红线、冲突保护锁、安全把关分级、交接与路由都在这。"
version: 4
---
**What** — the one page every task reads first.
**When** — before any change to this site project.
**Stop at** — anything this page does not authorize.
**Hands to** — the skill named by the routing table (§4).

# 总规矩

## 1. 进门三件事
1. 先读这一页，再读一张任务卡；两张都读完才动手。
2. 没听到“开始改”就只讨论、只出方案，不改任何文件；聊多久由用户定。
3. 动手前先拿协作锁：优先通过 MCP `psb_session_control`（`action: "begin"`）或 CLI `psb session begin` 开启会话锁（Studio 自动进入「AI 锁定中」只读态并拦截手动写入）；改完并过检后，调用 `psb_session_control`（`action: "end"`）或 `psb session end` 收尾提交并释放锁。

## 2. 红线（不可商量）
- 不并发写入：写操作前先查锁状态；锁被他人或未收尾进程占用就停，永不私自执行 `force-unlock`（崩溃残留由用户在 Studio 点「恢复干净状态」或在确认无活进程后显式授权执行 `psb session force-unlock --ack-i-checked`）。
- 严禁修改、覆盖或删除 `assets/originals/` 下的任何原片字节；一切水印、EXIF 画廊底框、旋转与裁切焦点只作用于派生图与元数据。
- 不编事实：拍摄者、地点、参数、日期照实，不知道就问；严禁读取或输出 EXIF GPS 经纬度坐标，也严禁在站点文件、`.studio/` 或对话里写入任何明文第三方托管 API 密钥、访问令牌或明文密码（自托管模式下 `.studio/auth.json`、`sessions.json`、`mcp-tokens.json` 仅由系统以 `0600` 哈希形式管理，禁止手改或暴露明文）。
- 不抄参数表、字段表、诊断码、退出码；CLI 参数随时跑 `psb --help` 核实。
- v2 官方内容优先用当前风格族（`swiss-editorial` / `soft-minimal`）已准入的官方随包板块；需要交互探索先走 psb-prototype，正式私有扩展放到站点 `blocks/<板块名>/<版本>/` 下（psb-custom-block），严禁与官方板块重名、不改官方随包原稿。v1 只读兼容，不静默升级。
- 删除前必须确认，并先查有没有页面引用；一次调用对应一个明确意图与一次提交。
- 冻结规格文件不就地改；规则层只出结构化诊断 `{code,severity,params,target}`。

## 3. 安全把关三级策略与建议边界
- 站点 `.studio/ai-policy.json`（可在 Studio「AI 助手」页调整）决定 AI 修改如何生效：
  1. **直接生效（`auto`）**：过检后直接写入并提交。
  2. **分级把关（`tiered`，默认）**：单条文案、选片打标、局部参数微调、本地构建（`build`）直接生效，离线压缩包导出（`export`）直接输出到 `exports/`；整页重排、批量改动（>= 5 个实体）、跨风格族重映射（`style-swap`）、删除实体、启用自定义板块、正式发布（`publish`）等高影响操作自动暂存为提案（`.studio/ai-proposals/`），等待用户在工作台可视化对比后「采纳」或「丢弃」。
  3. **全部暂存（`staging`）**：所有写入意图（含 `build` 与 `publish`）一律先生成提案，经人审核后再落盘；离线压缩包导出（`export`）拒绝 AI 直接执行（返回 `human-approval-required`，须由用户在工作台手动导出或调整档位）。
- 红线之外，卡里写的都是“默认这样做”；用户一句话就能推翻。每张卡最多 2 条硬规则。

## 4. 路由表（18 张任务卡）
- 不知道从哪开始 / 给谁看 / 怎么分栏目 → psb-plan
- 照片太多 / 看片标星 / 分组 / 排序 / 旋转与构图焦点 / 起名 → psb-curate
- 建站 / 加单作或组照 / 加合集 → psb-new
- 挪位置 / 调顺序 / 改父子 / 导航挂载 / 删除或移入回收区 → psb-organize
- 普通页放哪些板块 / 安装或保存组合 / 页面太乱 → psb-compose
- 改标题 / 正文 / 介绍 / 随图说明 / 地点名 / 多语言文案 / 导航字 → psb-copy
- 首页开场 / 首页放哪几张 / 首页板块顺序 → psb-home
- 点开照片 / 灯箱 / 上下张 / 相机 EXIF 与参数展示 → psb-detail
- 手机上不对 / 字太小 / 按钮点不到 → psb-mobile
- 主题色盘与字体 / 渐进式换风格（`style-swap`） / 板块风格探索 → psb-skin
- 探索交互板块原型画稿（Tokens / 静态退化 / 安全脚本规范） → psb-prototype
- 正式制作或维护站点私有板块（`blocks/<id>/<version>/`） → psb-custom-block
- 加可见水印 / 相机 EXIF 底框 / 防右键拖拽保护 / 版权举证 → psb-protect
- 导航放哪 / 四态语言切换器 / 页脚 / 关于页 / 署名页 → psb-frame
- 看看我的站有什么问题 / 改完验收 / 导出验收 / 上线复查 → psb-audit
- 检查报错了 / 发布不让过 / 自定义板块检查未通过 → psb-fix
- 本地检查与正式构建到 `dist/<locale>/` → psb-publish
- 导出部署包 / 引导公网部署、覆盖更新与回退 / 线上排障、公网复检与维护无密钥上线档案 → psb-deploy

## 5. 四条横切
- **开工**：检查 `.studio/TASTE.md`（品味偏好）与 `.studio/ai-focus.json`（Studio 当前焦点），通过 `psb_session_control`（`begin`）或 `psb session begin` 取会话锁并记下 `sessionId`；不并发。
- **收工**：先跑 `psb check --level save`（或对应级别检查，可带 warning），再调用 `psb_session_control`（`end`）或 `psb session end` 校验、提交并释放锁；切勿停留在半锁状态。
- **检查**：`psb check`（及 `psb deploy-check`）只读、不取锁、不写盘；不过先交 psb-fix。
- **多站与只读上下文**：MCP 场景下可用 `psb_list_sites` / `psb_switch_site` 确认并切换目标站点，改前先读 `psb://site/overview` 与 `psb://studio/selection`。

## 6. v2 站点与板块项目基线
- 先看真实版本（`schemaVersion: 2`）；v2 页面持久化只写 `layout`（`blocks[]`、`chrome`、`surface`），不混回旧 `modules`，也不将旧 `psb link set --page --modules` 用于 v2。
- 官方随包提供 `swiss-editorial` 与 `soft-minimal` 两大风格族共 597 块个人站板块与官方组合配方（`compositions`），支持 `style-swap` 三层渐进换装（微调主题 / 跨族重映射 / 起手重装与一键恢复）。
- 站点内置 C2 无损保护（水印 / EXIF 底框 / 防盗脚本）、D1–D2 自动 EXIF 读取（不含 GPS）、无损 90° 旋转、归一化构图焦点、`ambientColors` 氛围底色、双格式 `AVIF + WebP`、全屏灯箱与四态多语言切换器（`localeSwitcher`）。
- 站点私有扩展遵循 psb-prototype（画稿规范）与 psb-custom-block（`blocks/<板块名>/<版本>/` 落地与静态校验）。

## 7. 读输出
- CLI `stdout` 只有一个 JSON：成功看 `value`，失败看 `errorKind`；退出码查 `psb --help`；人话放对话，不写进 `stdout`。

## 8. 兜底
- 像两张卡：按「想→骨架→页面→外观→收尾→上线」取最早；都不像：只读 `psb content list` / `psb content show`，问二选一；用户点名听用户的。
