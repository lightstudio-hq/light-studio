// ESLint 10 flat config（toolchain §10）。
// 约定：type-aware 规则只作用于 .ts/.tsx；.mjs 脚本走非 type-aware 的 js 规则；
// react-hooks / react-refresh 只对 apps/studio 生效（D-012：Studio 是唯一 React 宿主）。
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

const TS_FILES = ['**/*.ts', '**/*.tsx'];

/** type-aware 只对 TS 开：每个文件必须能被某个 tsconfig.json 接住。 */
const tsconfigFiles = tseslint.configs.recommendedTypeChecked.map((config) => ({
  ...config,
  files: TS_FILES,
}));

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-server/**',
      '**/coverage/**',
      // 桌面壳打包产物（ADR-0029）：win-unpacked 里是压缩后的内核与界面 bundle。
      '**/release/**',
      'tests/.tmp/**',
      // 工作流运行时自产文件（.gitignore 已忽略，永不入库）；类型感知规则也会因它
      // 不在任何 tsconfig project 里而报 parsing error。
      '**/.zcode/**',
      '.changeset/**',
      // 证据快照副本：review-assets/<候选>/00-round-start/tracked-copy 是审查用的源码
      // 副本（只读证据，永不构建、不在任何 tsconfig project 里），lint 不掺手；
      // 其余证据（报告、日志、清单）照常受检（W16 F1-02 修复批起）。
      'apps/site-runtime/review-assets/**/00-round-start/tracked-copy/**',
      // 证据目录里的一次性红证/复现脚本（probes/）是封存原件：跑完即冻结，不参与
      // lint（改了字节就不再是原件）；报告、日志、清单照常受检。
      'apps/site-runtime/review-assets/**/probes/**',
      // 证据前像（preimages/）：改动前的逐字节副本，r107 起按原扩展名保存。它们只读、
      // 永不构建、不在任何 tsconfig project 里；与 probes/ 同理不参与 lint。
      'apps/site-runtime/review-assets/**/preimages/**',
      // 说明书生成物（ADR-0036）：scripts/gen-skills.mjs 的产出，内容一致性由
      // pnpm skills:check 把关，lint 不掺手。
      'packages/skill-cli/src/skills.generated.ts',
      // 离线运行时厂商压缩资产（ADR-0099 / D-298）：按上游原始字节保存以保 SHA-256 一致，lint 不掺手。
      'apps/site-runtime/runtime-vendors/**',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.mjs', '**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      // Node 全局由运行时提供；TS 侧由 @types/node 提供，ESLint 不需要再定义一份。
      'no-undef': 'off',
    },
  },
  // 证据目录里的一次性复现/验证脚本是 CommonJS（.cjs），同样由 Node 运行时提供全局。
  {
    files: ['**/*.cjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
    },
    rules: {
      'no-undef': 'off',
    },
  },
  ...tsconfigFiles,
  {
    files: TS_FILES,
    languageOptions: {
      parserOptions: {
        // 开发期跨包引用走 @psb/source 条件（D-060）；lint 只认这一份配置，不再用
        // projectService 自动发现，避免和 pnpm typecheck 解析出两套程序。
        project: ['./tsconfig.lint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'lucide-react',
              message:
                'ADR-0123: lucide-react has been replaced by @phosphor-icons/react inside @psb/ui-kit.',
            },
            {
              name: '@phosphor-icons/react',
              message:
                'ADR-0123: Import semantic icons from @psb/ui-kit (never barrel-import @phosphor-icons/react).',
            },
          ],
          patterns: [
            {
              group: ['@phosphor-icons/*'],
              message:
                'ADR-0123: Only packages/ui-kit/src/components/{icons,nav-icon}.tsx may import @phosphor-icons/* subpaths.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/ui-kit/src/components/icons.tsx',
      'packages/ui-kit/src/components/nav-icon.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'lucide-react',
              message: 'ADR-0123: lucide-react has been replaced by @phosphor-icons/react.',
            },
            {
              name: '@phosphor-icons/react',
              message:
                'ADR-0123: Import individual icons from @phosphor-icons/react/dist/ssr/<Name> (Vite uses treeshake: false).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/studio/**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': 'warn',
    },
  },
  {
    files: ['scripts/**/*.mjs', 'tests/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  prettier,
];
