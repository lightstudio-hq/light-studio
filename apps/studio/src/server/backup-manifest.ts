/**
 * 完整项目备份打包（`backup-archive.ts`）与恢复（`backup-restore.ts`）共用的唯一正式文件与目录清单。
 *
 * 严格遵循 `docs/specs/project-layout.md`（正式内容、自定义板块、用户组合配方、迁移记录、
 * 技能说明书、原片与 Git 历史），显式排除 `.studio/`、`.lock`、`dist/`、`exports/`、
 * `.drafts/`、`.trash/`、`assets/public/` 等运行态或可重建目录。
 *
 * 注意：`apps/desktop/src/restore-project.ts` 受 D-144 零业务依赖边界限制不能导入本文件，
 * 改动此清单时需同步核对桌面端恢复白名单（由单测保证两端一致）。
 */

/** 顶层允许打包与恢复的正式文件。 */
export const BACKUP_FORMAL_FILES = [
  'project.json',
  '.gitignore',
  '.gitattributes',
  'AGENTS.md',
] as const;

/** 非 Git 的正式备份目录（按 POSIX 相对路径，不含末尾斜杠）。 */
export const BACKUP_FORMAL_DIRS = [
  'content',
  'assets/originals',
  'blocks',
  'compositions',
  'migrations',
  '.agents',
] as const;

/** 可选随包的历史目录（由 `includeGit` 控制是否打包）。 */
export const BACKUP_OPTIONAL_GIT_DIR = '.git' as const;

/** 恢复白名单：精确允许的顶层文件集合。 */
export const BACKUP_ALLOWED_EXACT_FILES: ReadonlySet<string> = new Set(BACKUP_FORMAL_FILES);

/** 恢复白名单：允许的目录路径前缀（含末尾 `/`）。 */
export const BACKUP_ALLOWED_DIR_PREFIXES: readonly string[] = [
  ...BACKUP_FORMAL_DIRS,
  BACKUP_OPTIONAL_GIT_DIR,
].map((dir) => `${dir}/`);

/** 恢复白名单：允许作为 tar 目录条目出现的顶层/父级目录集合。 */
export const BACKUP_ALLOWED_TOP_DIRS: ReadonlySet<string> = new Set([
  'assets',
  ...BACKUP_FORMAL_DIRS,
  BACKUP_OPTIONAL_GIT_DIR,
]);

/** 备份不含 `.git/` 时重建初始 Git 历史纳入追踪的正式路径（排除默认不入 Git 的原片）。 */
export const BACKUP_GIT_TRACK_PATHS: readonly string[] = [
  ...BACKUP_FORMAL_FILES,
  ...BACKUP_FORMAL_DIRS.filter((dir) => dir !== 'assets/originals'),
];
