# 本地示例站 · 生成图片演示（W16 S7 P5）

这是 **Light Studio（光影工坊）** 的**本地示例**：全部照片由用户本机的 AI 图片工具生成（qwen-image-local），
文字是演示文案，**不代表真实摄影作者经历**。它演示「普通示例站使用已有正式模板」的完整链路，
与生产 registry、官方组合无任何关系（ADR-0080 / D-231）。

## 目录

| 路径 | 内容 |
| --- | --- |
| `manifest/source-inventory.json` | 54 张源图全量清单（原图 SHA/字节、sidecar SHA、宽高、模型/提示词/seed；缺字段记 unknown；不含机器绝对路径） |
| `manifest/selection.json` | 32 张选中记录（用途角色、派生参数）与 22 张未选状态 |
| `site-project/` | 真正可构建的示例项目（`project.json` + `content/` + `assets/originals/` 预览级派生 WebP） |
| `site-project/dist/` | 构建产物（`build-local-photo-example.mjs` 生成，`dist/<语言>/`） |
| `build-entry.ts` | 构建入口（走既有正式模板与既有构建函数，固定时钟保证产物可复现） |

## 怎么重建

三个脚本都必须**显式**给素材根与输出根（不内置任何机器路径）：

```bash
node scripts/build-local-photo-manifest.mjs --source-root <生成图目录> --out-root examples/local-photo-site
node scripts/prepare-local-photo-example.mjs --source-root <生成图目录> --out-root examples/local-photo-site [--force]
node scripts/build-local-photo-example.mjs --example-root examples/local-photo-site
```

生成是幂等的：同一源目录 + 同一清单重跑零改动；目标已存在且内容不一致时拒绝覆盖（确认才 `--force`）。
源目录全程只读。仓库里只进 32 张预览级派生图（最长边 1600 的 WebP，约 3.2 MB），
**不含**任何原始 PNG（约 135 MB 留在用户磁盘）。

## 页面角色

构建后 `site-project/dist/zh-CN/`（`en/` 同构）：

1. **首页** `index.html` — 目录 + 近作章节 + 合集展列；
2. **展列（列表/组照）** `gallery/index.html` — 跟随合集的展列页；
3. **作品详情** `<work-slug>/index.html`（如 `journeys/`）与结构占位 `detail/`；
   另有 `studio/`（关于）。

页面里 `{{...}}` 之类的通用图片绑定照常读取项目自身 `content/`（assets.json → works →
模块引用），没有任何写死的机器路径——把 `site-project/` 拷到别的机器、换成自己的
`assets/originals/` 与内容，构建流程不变。

## 边界

- 示例项目使用 schemaVersion 1 + 内置正式模板 `editorial-black`，是「用户自建组合」性质，
  不构成生产准入或官方组合名单（ADR-0078 §3.4、ADR-0080 §3.4）。
- quarantined 导出块的演示只走既有 review-only 链（`apps/site-runtime/review-assets/`），
  不经过本示例项目。
- 来源声明：本目录的 54 张图登记为**用户来源 + 用户确认可用于本项目**；不据此宣布已完成
  平台条款独立核实，也不改 P4 历史矩阵。
