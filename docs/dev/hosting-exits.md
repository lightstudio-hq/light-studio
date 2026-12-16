---
title: 托管出口指引（四类出口）
summary: 面向站长的部署出口指南——zip 手动上传、对象存储、托管平台、自托管四条路各写「前置条件 → 步骤 → 常见坑」，全部从 build-output.md 的产物事实出发，不发明未实现的开关
status: living
updated: 2026-12-16
sources:
  - docs/specs/build-output.md
  - docs/specs/skill-commands.md
  - docs/records/2026-10-20-gap-review.md
  - docs/dev/visual-restoration-plan.md
  - docs/dev/wave11-deploy-brief.md
---

# 托管出口指引（四类出口）

> 给站长（懂产品不懂代码）的部署指南。产品**不代部署、不要账号、不产生「已上线」状态**（gap-review §2.4 边界）——你的站点是一堆静态文件（构建产物 `dist/`），把它放到任何「能开静态网站」的地方就完成上线。四条路按「动手最少」排序，从上往下选。

## 0. 先知道产物长什么样

`psb build` 之后，项目里的 `dist/` 目录就是**整个网站**：

- `dist/<语言>/`——每种语言一个目录（如 `zh-CN/`、`en/`），里面是 `index.html`、各页面目录、图片等；**没有服务端程序、没有数据库**，放到任何静态托管都直接能开。
- 里面的链接是**相对链接**（或按 `project.json` 里 `site.basePath` 配置的站根绝对链接）——这正是四条出口都通用的原因。
- `dist/.preview/` 是预览产物（自己看用）、`dist/.staging/`、`dist/.trash/` 是工作目录——**上传时不用管**（见 ① 的 zip：`psb export` 只打包 `dist/` 现状，zip 里的 `build-index.json`、`site-manifest.json` 是给检查工具看的，多传不多事）。
- 「下一步上线」三句话（Studio 发布面板同款口径）：把输出目录上传到任意静态托管（对象存储 / 静态站点服务均可）；绑定自己的域名并配置 HTTPS 证书；用中国大陆节点要先完成 ICP 备案再对外访问。

---

## ① zip 手动上传（最普适，保底出口）

**前置条件**：已构建（`dist/` 存在）；有一个「能上传文件」的地方（网盘挂静态页、虚拟主机、对象存储、服务器均可）。

**步骤**：

1. 在项目目录执行 `psb export --out 站点.zip`（或在 Studio 点导出）——按静态托管开箱即部署结构打包 zip（不联网、不改项目文件、磁盘 `dist/<语言>/` 原结构不变；`dist/` 不存在会直接报 `dist-missing`，先 `psb build`）：
   - **单语言站点**：唯一的 `dist/<语言>/` 内容直接平铺到 zip 根目录（根层即 `index.html`、`assets/`、`.nojekyll` 与 `_headers`），访问 `/` 即可直接打开首页。
   - **多语言站点**：zip 根目录保留各 `<语言>/` 子目录，并自动附带根引导页 `index.html`（自动跳转到默认语言并提供语言入口）、`.nojekyll` 与 `_headers`。
2. 把 zip 传到目标位置，**解压**（或支持直接上传/拖拽 zip 的平台直接拖入）。解压出来的目录就是网站根目录。
3. 让目标位置「以解压目录为根开静态网站」（各家都叫「静态网站 / 网站根目录 / 默认文档」，默认文档就是根目录里的 `index.html`，无需额外设置）。
4. 单语言站直接打开 `https://你的域名/` 验收；多语言站打开 `https://你的域名/` 自动跳到默认语言，或直接打开 `https://你的域名/<语言>/`（如 `https://example.com/zh-CN/`）验收每种语言。

**常见坑**：

- **解压后多套了一层**：有些面板解压会带出 `站点/` 一层目录，把「网站根」指到直接包含 `index.html`（单语平铺或带 `<语言>/` 子目录）的那层，别指到 zip 名那层。
- **直接拷贝磁盘 `dist/` 而非用导出 zip 时访问根路径 404**：磁盘 `dist/` 根目录本身只按 `<语言>/` 分目录、没有总 `index.html`；使用 `psb export` / Studio 导出的 zip 已内置根目录 `index.html`（单语直接平铺首页、多语提供默认语言引导页），或若直接上传磁盘 `dist/`，把入口指向 `/<语言>/` 或配置默认文档重定向到 `/zh-CN/` 即可。
- **`--out` 的 zip 已存在会直接报错不覆盖**（设计如此）：换个文件名或删掉旧的再导。

## ② 对象存储静态托管（阿里云 OSS / 腾讯云 COS）

**前置条件**：有云账号并建好 Bucket（桶）；已构建或已导出 zip。

**步骤**（两家几乎一致，以 OSS 为例）：

1. Bucket 概览开「**静态页面**」（默认首页填 `index.html`；子目录首页按各家默认即可）。
2. 上传 `dist/` **里面的内容**（不是 `dist` 这层文件夹本身）：把 `zh-CN/`、`en/`、`build-index.json` 等原样传到桶根。用「上传文件夹」或 zip 导入功能都行。
3. （可选）绑定自定义域名 + 开 HTTPS 证书；之后用 `https://你的域名/zh-CN/` 访问。

**常见坑**：

- **上传成 `dist/zh-CN/…`**：多套一层 `dist`，访问路径全变——桶根应该直接能看到 `zh-CN/` 目录。
- **`basePath` 子路径**：如果这个站在你的域名下走子路径（如 `example.com/portfolio/`），要先在 `project.json` 的 `site.basePath` 填 `/portfolio` 再构建；**构建完再改是无效的**（链接是构建期生成的）。不挂子路径就不用管。
- **国内访问**：用大陆地域的桶需要域名备案；不想备案就走 ③/④ 或选境外地域（慢）。
- 私有桶直接外链打不开：静态网站要开「公有读」或走绑定的自定义域名。

## ③ 托管平台（Vercel / Netlify / GitHub Pages）

**前置条件**：能访问对应平台并有账号（国内访问这些平台可能不稳定，属预期）；已构建。

**步骤**：

1. **Cloudflare Pages / Netlify / Vercel**：导出包已自带根 `index.html`、`.nojekyll` 与单 `*` 规则的静态资源长效缓存 `_headers`（单语言用 `/assets/*`，多语言用 `/:locale/assets/*`）。Netlify（Deploy manually）或文件数不超过 **1,000** 的单语小站可直接向 Cloudflare Pages 网页后台（Direct Upload，单次最多 1,000 个文件、单文件不超过 25 MiB）拖拽目录或 `.zip`；多语言站或大型图集若超过 **1,000** 个文件，请改用官方命令行 `npx wrangler pages deploy <解压目录> --project-name <项目名> --branch main` 上传（上限 20,000 个文件；首次 `pages project create` 若提示 `Missing entry-point` 可加 `--force`），或连接 Git 仓库部署（框架选「Other / 无」，输出目录指到解压/构建根目录）。
2. **GitHub Pages**：将导出 zip 解压后的内容（已自带 `.nojekyll` 与根 `index.html`）推到仓库或 `gh-pages` 分支，在仓库 Settings → Pages 选该来源；入口为 `https://用户名.github.io/仓库名/`（单语直接打开首页，多语自动进入默认语言或访问 `https://用户名.github.io/仓库名/<语言>/`）。
3. （可选）绑自定义域名 + 平台自带 HTTPS。

**常见坑**：

- **GitHub Pages 走子路径**（`/仓库名/`）：默认情况下 `site.basePath` 留空（`''`）会生成**相对链接**，部署到 `/仓库名/` 子路径下**本身即可正常跳转与加载图片，无需填写 `basePath`**，不会因此 404；只有当你明确希望产出以 `/仓库名/...` 开头的绝对路径前缀时，才在发布前把 `site.basePath` 设为 `/仓库名`（若设了非空 `basePath`，切勿把该构建包部署到根域名 `/`）。
- **只上传了 `index.html` 一个文件**：页面、脚本、样式与图片（`assets/`）要整包一起上传，不能只传单个 `index.html`。
- **Cloudflare Pages 网页拖拽超出 1,000 文件上限**：网页控制台 Direct Upload 最多收 1,000 个文件，多语言或大图集请改走 `wrangler pages deploy` 命令行上传（最多 20,000 个文件）。
- 平台自动构建（框架预设）不要选：本项目没有平台侧构建步骤，产物在本地 `dist/`，直接当静态内容部署即可。

## ④ 自托管（NAS / 自己的服务器）

**前置条件**：有一台能跑「静态文件服务」的机器（Nginx、Caddy、NAS 的 Web 服务、`python -m http.server` 都算）；已构建或已导出 zip。

**步骤**：

1. 将导出 zip 上传并解压到服务器某目录（如 `/var/www/mysite`），或直接把磁盘 `dist/` 的内容拷入该目录。
2. 静态服务把「根」指到该目录。Nginx 最小配置：
   ```nginx
   server {
     listen 80;
     server_name example.com;
     root /var/www/mysite;   # 这层目录里能看到 zh-CN/
     index index.html;
   }
   ```
   Caddy 更短：`example.com { root * /var/www/mysite; file_server }`。
3. 若上传的是导出 zip，直接打开 `http://服务器/` 验收；若直接拷贝磁盘 `dist/`，打开 `http://服务器/<语言>/` 验收；公网访问配域名 + HTTPS 证书。

**常见坑**：

- **`root` 指错层**：`root` 那层要能直接看到 `zh-CN/` 目录；指到 zip 名那层就 404。
- **子路径部署**：挂在 `example.com/blog/` 下 = `basePath=/blog`，同样**构建前**填 `project.json`；或者给该子路径单独一个 server 块当根。
- **目录列表能被翻**：有些默认配置会列出目录，静态服务里关掉 `autoindex`（Nginx）/ 用显式 file_server。

---

## 附：怎么选

| 场景 | 推荐 |
| --- | --- |
| 完全不想折腾、有一块网盘/虚拟主机 | ① zip |
| 国内访问优先、已有云账号 | ② OSS/COS（备案后） |
| 境外访问优先、想要免费 HTTPS | ③ Vercel/Netlify |
| 有 NAS / 服务器，一切自己来 | ④ 自托管 |

四条路的前提都只有两个：**构建产物是静态的**、**链接按相对或 basePath 生成**（build-output.md §8）——这就是「一个产物、多个出口」的全部秘密。平台 API 集成式的自动部署不在本指引范围（等真实用户反馈再排期）。
