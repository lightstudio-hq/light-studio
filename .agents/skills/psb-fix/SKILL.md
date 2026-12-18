---
name: psb-fix
description: "Fix errors until checks pass: resolve diagnostics, broken refs, custom block CSS/script violations, and deploy-check issues one by one. 用户说“检查报错了”“发布不让过”“自定义板块脚本报错”时用。"
version: 4
---
**What** — turn a failing check into a passing one.
**When** — `psb check`, `psb verify`, `psb deploy-check`, or custom block audits report blocking errors.
**Stop at** — new features, redesigns (`psb-compose` / `psb-skin`), or silent data fabrication.
**Hands to** — `psb-publish` or `psb-deploy` once checks pass, `psb-audit` to re-test affected paths.

# 修错

## 什么时候用我
- 「检查报错了，帮我看看。」
- 「发布的时候不让过，或者说我有几张图找不到。」
- 「自定义板块的 CSS 或 `script.mjs` 被静态安全检查拦下了。」
- "The check or publish gate is failing."
- "My custom block failed static validation."

## 我怎么干
1. **先读完整诊断再拿锁**：跑只读 `psb check`（或针对部署跑 `psb deploy-check`、针对自定义块跑 MCP `psb_custom_block_studio`），读清 `errorKind`、`code`、`target` 与行列号；先处理 `error` 级阻塞项，warning 另行提示。
2. **持锁单点修复**：开启协作锁（`psb_session_control` `begin` 或 `psb session begin`），一次只修一处、修完重跑复检；绝不批量乱猜、不顺手改无关内容，也不篡改 `assets/originals/`。
3. **按规则定位修**：断链、缺字段、自定义块 `style.css` 越界（`@import`/`@font-face`/`position: fixed`）或 `script.mjs` 违规（`innerHTML`/联网/存储/缺 `init()`）按具体行列号与规则修复。
4. **三轮止损**：同一问题最多尝试 3 轮；仍未通过就停下如实说明卡点与需要人决定的事项，收尾时按 `psb_session_control`（`end`）或 `psb session end` 交还干净状态。

## 我不干什么
- 不加新功能、不重新排版或换风格（→ 对应任务卡）、不代发布/部署（→ `psb-publish` / `psb-deploy`）。
- 规则报错只读诊断结果，不自己编造不存在的诊断码或错误句。

## 收工前
- `psb check`（以及命中的 `psb verify` / `psb deploy-check`）全部通过（可带 advisory warning）。
- 最后一句人话：「3 个阻塞错已修好并复检通过，还剩 1 条提示，不影响发布。」
