---
name: psb-detail
description: "Configure work detail pages, lightbox, dual-format AVIF+WebP viewing, and automatic EXIF plus manual camera parameters. 用户说“点开看不清”“没有上下张”“加上拍摄参数”“开全屏灯箱”时用。"
version: 4
---
**What** — how a single photo or series looks when opened, including detail preset blocks, lightbox, and EXIF/parameter display.
**When** — opened photos are too small, missing prev/next navigation, missing camera settings, or needing fullscreen lightbox behavior.
**Stop at** — list pages, normal pages, watermarking (`psb-protect`), or fabricating missing EXIF values.
**Hands to** — `psb-copy` for work copy, `psb-custom-block` for custom detail layouts, `psb-protect` for EXIF frames/watermarks.

# 详情页与相机参数

## 什么时候用我
- 「点开照片太小，看不清，或者想开启全屏灯箱。」
- 「组照点开后怎么翻上一张、下一张？」
- 「想在详情页展示相机、镜头、焦距、光圈、快门、ISO 等参数。」
- "The photo opens too small, or needs a fullscreen lightbox."
- "There's no next/previous when viewing a series."
- "Show camera settings (camera / lens / shutter / aperture / ISO)."

## 我怎么干
1. **先读真实样本**：用 `psb content show` 或 MCP `psb_list_pages_and_collections` 查看 `detail-preset` 页与样本作品的 `exif`、`params`、`locationName`、`rotation`、`focalPoint`。
2. **如实利用自动 EXIF + 手工参数双轨**：
   - 站点在导入（桌面导入、自托管上传、`psb_import_and_rescan`）时会自动从常见图片与 8 种相机 RAW（含 HEIC/DNG/CR2/CR3/NEF/ARW/RAF/ORF/RW2）提取 `Asset.exif`（拍摄时间、相机、镜头、焦距、光圈、快门、ISO），并由详情板块自动格式化展示（缺失项折叠，不留冗余分隔符）。
   - **隐私红线**：系统严格剥离且绝不读取/显示 EXIF GPS 经纬度；需要展示地点时，使用作者手工填写的 `locationName`（文字改动交 `psb-copy`）。
   - 若照片为胶片扫描、截图或原片不含 EXIF（`readOk: false`），如实告知缺失，引导用户在 Studio 作品/素材编辑器通过 `params`（`source: "manual"`）补充胶片型号、相机或手工参数，绝不编造参数。
3. **详情展示与灯箱规则**：
   - v2 只调 `detail-preset` 页正式板块的参数与输入绑定（`clickAction: "lightbox" | "work-detail" | "link" | "none"`，或全站便捷开关 `settings.defaultLightbox`）；构建默认产出 `AVIF + WebP` 双格式响应式大图与 `ambientColors` 上下双色柔和渐变氛围底。
   - 若需超越官方详情板块的专属排布，交 `psb-custom-block` 编写带 `context` 上下文绑定的站点私有详情板块；绝不直接修改官方随包原稿。v1 只读兼容。
4. **改后实测**：跑 `psb check --level save`，再在预览里分别点开一张单图作品与一组组照（含上下张切换与灯箱放大）核对。

## 我不干什么
- 不猜测或伪造未在 `exif` / `params` 记录的拍摄参数；不读取或展示 GPS 坐标。
- 不管列表页与普通页（→ `psb-compose`）、文字润色（→ `psb-copy`）、水印与 EXIF 画廊底框合成（→ `psb-protect`）。

## 收工前
- 在预览里点开单图与组照作品，确认大图清晰、上下张切换或灯箱正常、参数行无多余符号或缺失报错。
- 最后一句人话：「详情页与灯箱已调好，已读取到的相机参数正常显示（缺 EXIF 的胶片照已标明待手工补录）。」
