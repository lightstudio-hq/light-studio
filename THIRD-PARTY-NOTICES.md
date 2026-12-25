# Third-Party Open Source Notices / 第三方开源组件声明

**Light Studio（光影工坊）** is licensed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)** (see [`LICENSE`](LICENSE)).  
This document lists key third-party open-source components bundled or used across the desktop application, Web Studio, core packages, and exported static-site runtime.

---

## 1. Bundled Runtime & Native Components / 随包分发或内置的关键组件

| Component | Version | License | Usage & Scope | Upstream / Corresponding Source |
| --- | --- | --- | --- | --- |
| **MinGit (Git for Windows)** | `2.55.0.5` (`v2.55.0.windows.5`) | `GPL-2.0-only` | Bundled **unmodified** as an application-private executable under `resources/git/` in the Windows desktop installer (`apps/desktop`). Used solely via child-process invocation for local site versioning; see `apps/desktop/vendor/THIRD-PARTY-NOTICES.txt` and `resources/git/LICENSE.txt`. | https://github.com/git-for-windows/git (upstream Git: https://github.com/git/git) |
| **libheif-js** | `1.23.7` | `LGPL-3.0` | Pure ESM + embedded WASM local HEIC/HEIF photo decoder in `@psb/media` (`packages/media`). | https://github.com/catdad-experiments/libheif-js |
| **Three.js** | `r170` (`0.170.0`) | `MIT` | Offline 3D gallery runtime stored under `apps/site-runtime/runtime-vendors/three/` (`three.min.js` + `LICENSE.txt`); emitted into static exports only on pages using an active 3D block. | https://github.com/mrdoob/three.js |
| **sharp** | `0.35.6` | `Apache-2.0` | High-speed local image derivation and metadata stripping in `@psb/media` and desktop kernel (`apps/desktop`). | https://github.com/lovell/sharp |
| **libvips** (via `@img/sharp-*`) | `8.x` | `LGPL-2.1-or-later` | Prebuilt image processing library underlying `sharp`. | https://github.com/libvips/libvips |
| **Plus Jakarta Sans** (`PlusJakartaSans-Latin-VF.woff2`, `PlusJakartaSans-LatinExt-VF.woff2`) | `@fontsource-variable/plus-jakarta-sans@5.3.1` | `SIL OFL 1.1` | Bundled offline variable Latin & geometric numeral UI font under `packages/ui-kit/src/assets/fonts/` (`OFL-PlusJakartaSans.txt` included alongside). | https://github.com/tokotype/PlusJakartaSans |
| **IBM Plex Sans SC** (`IBMPlexSansSC-Regular.woff2`, `IBMPlexSansSC-Medium.woff2`, `IBMPlexSansSC-SemiBold.woff2`) | `@ibm/plex-sans-sc@1.1.0` | `SIL OFL 1.1` | Bundled offline hinted Simplified Chinese UI sans-serif (`400` / `500` / `600`) under `packages/ui-kit/src/assets/fonts/` (`OFL-IBMPlexSansSC.txt` included alongside). | https://github.com/IBM/plex |
| **JetBrains Mono** (`JetBrainsMono-Latin-VF.woff2`) | `@fontsource-variable/jetbrains-mono@5.2.5` | `SIL OFL 1.1` | Bundled offline variable monospace UI font (EXIF, shortcuts, indices) under `packages/ui-kit/src/assets/fonts/` (`OFL-JetBrainsMono.txt` included alongside). | https://github.com/JetBrains/JetBrainsMono |

---

## 2. Core Libraries & Frameworks / 核心开源库与框架

| Component | License | Role in Light Studio | Repository |
| --- | --- | --- | --- |
| **React** (`react`, `react-dom`) | `MIT` | Web Studio user interface (`apps/studio`) | https://github.com/facebook/react |
| **Electron** | `MIT` | Windows & macOS desktop application shell (`apps/desktop`) | https://github.com/electron/electron |
| **@base-ui/react** | `MIT` | Accessible headless UI primitives (`packages/ui-kit`) | https://github.com/mui/base-ui |
| **lucide-react** | `ISC` | Unified vector icons (`1.94.0`, encapsulated exclusively inside `packages/ui-kit`, `ADR-0120`) | https://github.com/lucide-icons/lucide |
| **@tanstack/react-table** | `MIT` | Structured table views in Web Studio (`packages/ui-kit`) | https://github.com/TanStack/table |
| **exifr** | `MIT` | Local EXIF camera parameter extraction with `gps: false` enforced (`packages/media`) | https://github.com/MikeKovarik/exifr |
| **zod** | `MIT` | Runtime schema validation (`packages/core-schema`) | https://github.com/colinhacks/zod |
| **postcss** | `MIT` | Scoped CSS parsing and validation (`packages/templates`) | https://github.com/postcss/postcss |
| **yaml** | `ISC` | YAML frontmatter parsing and serialization (`packages/project-io`) | https://github.com/eemeli/yaml |

---

## 3. Corresponding Source & Compliance Notes / 对应源码与合规说明

- **GNU AGPL-3.0 §13 (Network Interaction)**: Anyone interacting remotely with a modified self-hosted Light Studio instance over a computer network is entitled to receive the Corresponding Source of that version under the terms of `AGPL-3.0-only` (see [`LICENSE`](LICENSE)).
- **MinGit (`GPL-2.0-only`)**: MinGit is distributed unmodified in `resources/git/` alongside its full `LICENSE.txt` and `mingw64/share/licenses/` notices, and invoked strictly as an external subprocess.
- **libheif-js (`LGPL-3.0`) & libvips (`LGPL-2.1+`)**: Included in full compliance with their respective LGPL licenses without removing copyright notices or license texts.
- **Plus Jakarta Sans (`SIL OFL 1.1`)**: Copyright 2020 The Plus Jakarta Sans Project Authors. Bundled unmodified under `packages/ui-kit/src/assets/fonts/` alongside [`OFL-PlusJakartaSans.txt`](packages/ui-kit/src/assets/fonts/OFL-PlusJakartaSans.txt) in compliance with SIL OFL 1.1 Condition 2.
- **IBM Plex Sans SC (`SIL OFL 1.1`)**: Copyright © 2017 IBM Corp. with Reserved Font Name "Plex". Bundled unmodified (`Regular`, `Medium`, `SemiBold` hinted `.woff2`) under `packages/ui-kit/src/assets/fonts/` alongside [`OFL-IBMPlexSansSC.txt`](packages/ui-kit/src/assets/fonts/OFL-IBMPlexSansSC.txt) in compliance with SIL OFL 1.1 Condition 2.
- **JetBrains Mono (`SIL OFL 1.1`)**: Bundled unmodified under `packages/ui-kit/src/assets/fonts/JetBrainsMono-Latin-VF.woff2` alongside [`OFL-JetBrainsMono.txt`](packages/ui-kit/src/assets/fonts/OFL-JetBrainsMono.txt) in compliance with SIL OFL 1.1 Condition 2.
