---
name: psb-protect
description: "Configure built-in non-destructive watermarks, EXIF gallery frames, and anti-theft protection while keeping originals untouched. 用户说“加水印”“图被搬走”“加相机参数底框”“防右键保存”“怎么举证”时用。"
version: 4
---
**What** — built-in non-destructive image protection (watermark, EXIF frame, anti-theft) and authorship proof.
**When** — photos need watermarks, EXIF gallery frames, right-click/drag protection, or copyright/authorship guidance.
**Stop at** — editing `assets/originals/`, fabricating invisible forensic watermarking, or server-side hotlink configs.
**Hands to** — `psb-copy` for copyright copy, `psb-frame` for footer/about notices, `psb-publish` / `psb-deploy` after updates.

# 保护与水印

## 什么时候用我
- 「给站里的照片加上边角文字水印或徽标。」
- 「想在照片下方加相机参数画廊底框。」
- 「防止访客直接右键保存或拖拽我的图。」
- 「图被人搬走了，怎么证明是我拍的？」
- "Add a watermark or EXIF frame to my photos."
- "Disable right-click / drag saving on my gallery."

## 我怎么干
1. **先读当前保护配置**：通过 `psb://site/overview` 或 `project.json` 了解站点版本与保护配置（`psb content list` 仅列作品、合集与页面，素材 ID 请查 `content/assets.json`）；v2 站点支持内建 `settings.mediaProtection` 无损保护三件套（均默认关闭，按需开启）。
2. **三项内建无损保护（原片 100% 只读）**：
   - **可见水印（`watermark`）**：支持文字水印或透明 PNG 徽标，支持五角位/居中、透明度、缩放比例与安全边距；
   - **相机 EXIF 画廊底框（`exifFrame`）**：支持纸白或深墨底色、底框比例及相机/镜头/曝光/年份/标题/作者字段勾选；**严禁读取或渲染 GPS 经纬度**；
   - **访客防盗（`antiTheft`）**：仅在开启时输出符合严格 `script-src 'self'` CSP 的外置 `.css` 与 `.mjs`（零内联脚本），禁止展示图右键与拖拽并可附提示文案，不拦截导航与灯箱操作。
3. **生效路径与顺序**：
   - 保护配置写入 `project.json` 的 `settings.mediaProtection`（可通过 Studio 设置页「图片保护与水印」实时预览面板，或 MCP `psb_style_and_protection` 调整）；
   - 水印与底框只在派生 `assets/public/<sha256>/` 与 `dist/` 时按「先旋正 `rotation` → 再叠水印 → 再向下扩展 EXIF 底框」合成，变更后自动通过保护摘要侧车刷新派生缓存，**绝不修改 `assets/originals/` 任何字节**。
4. **如实说明能力边界**：
   - 产品提供可见水印、EXIF 底框与前端防右键/禁拖拽，**不提供**隐形盲水印取证，也不配置托管端防盗链规则；
   - 版权举证仍应保留本机 RAW/底片、`assets/originals/` 原件与站点 Git 提交历史（版权文案交 `psb-copy` / `psb-frame`）。

## 我不干什么
- 不修改、覆盖或重编码 `assets/originals/` 里的原始照片文件。
- 不编造隐形水印或托管防盗链命令；不把未写入的 GPS 坐标放进底框或页面。
- 不替用户编造版权声明或年份（→ `psb-copy`）。

## 收工前
- 确认 `psb check` 通过，并在 Studio 预览或 `psb build --preview` 抽查保护后的派生图（含旋正后的图片、水印角位与底框是否清晰不裁字）。
- 最后一句人话：「已按要求开启图片保护（只作用于派生图，原片未动），预览里水印和底框位置正常。」
