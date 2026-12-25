/**
 * 参数解析（`skill-commands.md` §2 / §3.1 / §5）——纯函数，无 I/O。
 *
 * 这里断言的是**契约**：命令面封闭、参数校验、默认值。任何一条失败都意味着 agent
 * 生成的命令会被放行或被误拒，所以不做「实现怎样就写怎样」的快照。
 */

import { isAbsolute } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CHECK_LEVELS, parseInvocation } from '../../../packages/skill-cli/src/args.js';
import type {
  CommandName,
  Invocation,
  ParseOutcome,
} from '../../../packages/skill-cli/src/args.js';
import type { CliFailure } from '../../../packages/skill-cli/src/errors.js';

/** 假 cwd：解析只做路径拼接，不碰磁盘（测试必须 hermetic）。 */
const CWD = 'C:/work/proj';

/** 合法的 26 位大写 ULID（`data-model.md` §3 的 zId 形状）。 */
const SESSION_ID = '01JD8Q2W3X4Y5Z6A7B8C9D0E3H';

function isFailure(value: ParseOutcome | CliFailure): value is CliFailure {
  return 'errorKind' in value;
}

function parse(argv: readonly string[]): ParseOutcome | CliFailure {
  return parseInvocation(argv, CWD);
}

/** 合同要求解析成功；失败时把整条 argv 与真实结果写进 message，便于定位。 */
function expectInvocation(argv: readonly string[]): Invocation {
  const outcome = parse(argv);
  if (isFailure(outcome)) {
    throw new Error(
      `合同要求 ${JSON.stringify(argv)} 解析成功，实际返回 ${JSON.stringify(outcome)}`,
    );
  }
  expect(outcome.help, '§2.1 约定 3：普通调用不是 --help').toBe(false);
  expect(outcome.version, '§2.1 约定 3：普通调用不是 --version').toBe(false);
  if (outcome.invocation === undefined) {
    throw new Error(`${JSON.stringify(argv)} 解析成功却没有 invocation`);
  }
  return outcome.invocation;
}

/** 合同要求纯文本短路（`--help` / `--version`），返回 ParseOutcome。 */
function expectOutcome(argv: readonly string[]): ParseOutcome {
  const outcome = parse(argv);
  if (isFailure(outcome)) {
    throw new Error(
      `合同要求 ${JSON.stringify(argv)} 短路为纯文本调用，实际返回 ${JSON.stringify(outcome)}`,
    );
  }
  return outcome;
}

/** §3.4：参数层拒绝一律是 `usage`，载荷固定 `{ arg, expected, received }`。 */
function expectUsage(argv: readonly string[]): Extract<CliFailure, { errorKind: 'usage' }> {
  const outcome = parse(argv);
  if (!isFailure(outcome)) {
    throw new Error(
      `合同要求 ${JSON.stringify(argv)} 被拒绝为 usage，实际解析成功：${JSON.stringify(outcome)}`,
    );
  }
  expect(outcome.errorKind, `§3.4：${JSON.stringify(argv)} 必须是 usage`).toBe('usage');
  const failure = outcome as Extract<CliFailure, { errorKind: 'usage' }>;
  expect(typeof failure.usage.arg, '§3.4：usage 必须带 arg').toBe('string');
  expect(typeof failure.usage.expected, '§3.4：usage 必须带 expected').toBe('string');
  expect(typeof failure.usage.received, '§3.4：usage 必须带 received').toBe('string');
  return failure;
}

describe('§2 命令面封闭', () => {
  interface CommandCase {
    readonly argv: readonly string[];
    readonly command: CommandName;
    readonly label: string;
  }

  const COMMAND_CASES: readonly CommandCase[] = [
    { argv: ['init'], command: 'init', label: 'init' },
    { argv: ['check'], command: 'check', label: 'check' },
    { argv: ['build'], command: 'build', label: 'build' },
    { argv: ['publish'], command: 'publish', label: 'publish' },
    { argv: ['verify'], command: 'verify', label: 'verify' },
    { argv: ['deploy-check'], command: 'deploy-check', label: 'deploy-check' },
    { argv: ['mcp'], command: 'mcp', label: 'mcp' },
    { argv: ['session', 'begin'], command: 'session', label: 'session begin' },
    { argv: ['session', 'status'], command: 'session', label: 'session status' },
    { argv: ['session', 'end', '--session', SESSION_ID], command: 'session', label: 'session end' },
    {
      argv: ['session', 'force-unlock', '--ack-i-checked'],
      command: 'session',
      label: 'session force-unlock',
    },
  ];

  it('五条业务命令 + 四个会话动作都解析成 Invocation（command 与 commandLabel 对齐）', () => {
    for (const item of COMMAND_CASES) {
      const invocation = expectInvocation(item.argv);
      // §2.1：命令面只有 init / check / build / publish / verify + session 组
      expect(invocation.command, `§2.1：${JSON.stringify(item.argv)} 的命令`).toBe(item.command);
      // §3.2 第 3 条：commandLabel 就是信封里的 `command` 字段
      expect(invocation.commandLabel, `§2.1：${JSON.stringify(item.argv)} 的 commandLabel`).toBe(
        item.label,
      );
    }
  });

  it('§2.3 明确拒绝的命令一律 usage（module / import / serve / studio / repair / asset / deploy / content）', () => {
    const rejected: readonly (readonly string[])[] = [
      ['module', 'list'],
      ['import', '3-photos'],
      ['serve'],
      ['studio'],
      ['repair', '--auto'],
      ['asset', 'add'],
      ['deploy'],
      ['content', 'edit'],
    ];
    for (const argv of rejected) {
      expectUsage(argv);
    }
    // §2.3：`deploy` 连参数形态也不许有
    expectUsage(['publish', '--deploy']);
  });

  it('§2.1：session 的子命令封闭，未知子命令是 usage', () => {
    expectUsage(['session', 'resume']);
    expectUsage(['session', 'force-unlock', '--ack-i-checked', 'extra']);
  });
});

describe('§3.1 全局参数', () => {
  it('未知/拼错的选项是 usage（参数名只有 schema 声明过的那几个）', () => {
    // §3.1：长选项一律 `--kebab-case`，`--levels` 不是契约名（契约是 `--level`）
    expect(expectUsage(['check', '--levels', 'save']).usage.arg).toBe('--levels');
    // §5.3：`--local` 不是 `--locale`
    expectUsage(['build', '--local', 'zh-CN']);
    // §3.4：取值型选项缺值同样是 usage
    expect(expectUsage(['init', '--name']).usage.arg).toBe('--name');
    // §3.1：不接受多余的位置参数（`check` 没有位置参数）
    expectUsage(['check', '--assert-writable', 'extra']);
  });

  it('§3.1：--no-commit 只在 init / build / publish 上合法，默认关闭', () => {
    expectUsage(['check', '--no-commit']);
    expectUsage(['mcp', '--no-commit']);
    expectUsage(['session', 'status', '--no-commit']);

    for (const argv of [
      ['init', '--no-commit'],
      ['build', '--no-commit'],
      ['publish', '--no-commit'],
    ]) {
      expect(
        expectInvocation(argv).global.noCommit,
        `§3.1 / §7：${JSON.stringify(argv)} 必须接受 --no-commit`,
      ).toBe(true);
    }
    expect(expectInvocation(['build']).global.noCommit, '§3.1：默认关闭').toBe(false);
  });

  it('§3.1：--wait 只在写命令上有效，默认 0，范围 0–300', () => {
    expectUsage(['check', '--wait', '5']);
    expectUsage(['mcp', '--wait', '5']);
    expectUsage(['build', '--wait', '-1']);
    expectUsage(['build', '--wait', '301']);
    expectUsage(['build', '--wait', 'abc']);

    expect(
      expectInvocation(['build', '--wait', '5']).global.waitSeconds,
      '§3.1：合法等待秒数',
    ).toBe(5);
    expect(
      expectInvocation(['build', '--wait', '300']).global.waitSeconds,
      '§3.1：上端点 300',
    ).toBe(300);
    expect(expectInvocation(['build']).global.waitSeconds, '§3.1：默认 0').toBe(0);
  });

  it('§3.1：--session 必须是 26 位大写 ULID', () => {
    expect(expectInvocation(['check', '--session', SESSION_ID]).global.session).toBe(SESSION_ID);
    // 小写不是 ULID（zId 只认大写字母表）
    expectUsage(['check', '--session', SESSION_ID.toLowerCase()]);
    expectUsage(['check', '--session', 'short']);
    // 25 位：少一位也不合法
    expectUsage(['check', '--session', SESSION_ID.slice(0, 25)]);
    // 含 ULID 字母表排除的 `I` 也不合法
    expectUsage(['check', '--session', `${SESSION_ID.slice(0, 25)}I`]);
  });

  it('§3.1 / §5：--root 绝对化（解析层不校验存在性）', () => {
    const invocation = expectInvocation(['check']);
    expect(isAbsolute(invocation.global.root), '§3.1：--root 必须绝对化').toBe(true);
    const rooted = expectInvocation(['check', '--root', 'C:/work/other']);
    expect(isAbsolute(rooted.global.root)).toBe(true);
    expectUsage(['check', '--root', '']);
    // 省略 --root 也必须校验 cwd 长度与 Windows 保留名（AUD-152）
    expect(isFailure(parseInvocation(['check'], 'C:/work/' + 'a'.repeat(245)))).toBe(true);
    expect(isFailure(parseInvocation(['check'], 'C:/work/CON'))).toBe(true);
  });
});

describe('§5 逐命令默认值与校验', () => {
  it('§5.1 / §5.2 / §5.3：check / verify / init / build 的默认值与契约表逐项一致', () => {
    // §3.1 / checks.md §2：四级检查时机，顺序固定
    expect(CHECK_LEVELS, '§3.1：四级检查时机').toEqual(['save', 'relation', 'source', 'publish']);

    const check = expectInvocation(['check']).check;
    expect(check?.levels, '§5.2：check 默认跑 save,relation,source').toEqual([
      'save',
      'relation',
      'source',
    ]);
    expect(check?.only, '§5.2：--only 默认无').toEqual([]);
    expect(check?.assertWritable, '§5.2：--assert-writable 默认关闭').toBe(false);

    const verify = expectInvocation(['verify']).check;
    expect(verify?.levels, '§2.1：verify 是 check --level publish 的别名').toEqual(['publish']);

    const init = expectInvocation(['init']);
    expect(init.init?.sourceLocale, '§5.1：--source-locale 默认 zh').toBe('zh');
    expect(init.init?.locales, '§5.1：--locales 默认 [sourceLocale]').toEqual(['zh']);
    expect(init.init?.preset, '§5.1：--preset 默认 default').toBe('default');
    expect(init.init?.author, '§5.1：--author 默认空串').toBe('');
    expect(init.init?.name, '§5.1：--name 默认目标目录名，解析层不猜').toBeUndefined();

    const build = expectInvocation(['build']).build;
    expect(build?.preview, '§5.3：--preview 默认关闭').toBe(false);
    expect(build?.allowPartial, '§5.3：--allow-partial 默认关闭').toBe(false);
    expect(build?.locales, '§5.3：--locale 默认留空，由命令层取 site.locales 全量').toEqual([]);
  });

  it('§5.2：--only 只接受 CHK-01…CHK-12，可重复', () => {
    expect(expectInvocation(['check', '--only', 'CHK-01']).check?.only).toEqual(['CHK-01']);
    expect(expectInvocation(['check', '--only', 'CHK-12']).check?.only).toEqual(['CHK-12']);
    expect(
      expectInvocation(['check', '--only', 'CHK-01', '--only', 'CHK-12']).check?.only,
      '§5.2：--only 重复即累加',
    ).toEqual(['CHK-01', 'CHK-12']);

    expectUsage(['check', '--only', 'CHK-13']); // 规则号只到 CHK-12
    expectUsage(['check', '--only', 'CHK-1']); // 必须两位补零
    expectUsage(['check', '--only', 'chk-01']); // 必须大写
  });

  it('§5.1：--locales 必须包含 --source-locale，且去重', () => {
    expectUsage(['init', '--source-locale', 'zh-CN', '--locales', 'en']);
    // 默认 sourceLocale 是 zh：只给 en 同样不合法
    expectUsage(['init', '--locales', 'en']);

    expect(
      expectInvocation(['init', '--source-locale', 'zh-CN', '--locales', 'en,zh-CN']).init?.locales,
      '§5.1：语言列表可以多语言',
    ).toEqual(['en', 'zh-CN']);
    expect(
      expectInvocation(['init', '--source-locale', 'zh', '--locales', 'en,en,zh']).init?.locales,
      '§5.1：重复项只留一次',
    ).toEqual(['en', 'zh']);
  });

  it('§5.1：--name 非空、不得以 `.` 或空格结尾', () => {
    expectUsage(['init', '--name', '']);
    expectUsage(['init', '--name', 'my-site.']);
    expectUsage(['init', '--name', 'my-site ']);

    expect(expectInvocation(['init', '--name', 'my-site']).init?.name).toBe('my-site');
    expect(
      expectInvocation(['init', '--name', '我的站点']).init?.name,
      '§5.1：非空中文名合法',
    ).toBe('我的站点');
  });

  it('§5.5：session 必须带子命令；begin 接受 --task', () => {
    expectUsage(['session']);

    const begin = expectInvocation(['session', 'begin', '--task', '导入素材']);
    expect(begin.sessionAction, '§5.5：begin 的动作').toBe('begin');
    expect(begin.session?.task, '§5.5：--task 进锁记录，可为空').toBe('导入素材');
  });

  it('§5.5：force-unlock 必须带 --ack-i-checked，带上后解析成 ackIChecked', () => {
    expectUsage(['session', 'force-unlock']);

    const unlocked = expectInvocation(['session', 'force-unlock', '--ack-i-checked']);
    expect(unlocked.sessionAction).toBe('force-unlock');
    expect(unlocked.session?.ackIChecked, '§4.3 约定 4：人已确认').toBe(true);
    expect(unlocked.commandLabel).toBe('session force-unlock');
  });

  it('§4.3 S-Q06：v1 没有 --confirm，多传是 usage 而不是被忽略', () => {
    expectUsage(['session', 'end', '--session', SESSION_ID, '--confirm']);
    expectUsage(['session', 'force-unlock', '--ack-i-checked', '--confirm']);
    expectUsage(['session', 'begin', '--confirm']);
  });

  it('§5.4：--exclude 是 `page|work:<ULID>`，可重复；未知 kind 是 usage', () => {
    expect(
      expectInvocation(['publish', '--exclude', `page:${SESSION_ID}`]).publish?.excludes,
    ).toEqual([{ kind: 'page', id: SESSION_ID }]);
    expect(
      expectInvocation(['publish', '--exclude', `work:${SESSION_ID}`]).publish?.excludes,
    ).toEqual([{ kind: 'work', id: SESSION_ID }]);
    expect(
      expectInvocation([
        'publish',
        '--exclude',
        `page:${SESSION_ID}`,
        '--exclude',
        `work:${SESSION_ID}`,
      ]).publish?.excludes,
      '§5.4：--exclude 重复即累加',
    ).toHaveLength(2);

    expectUsage(['publish', '--exclude', `photo:${SESSION_ID}`]); // 只有 page / work
    expectUsage(['publish', '--exclude', 'page:short']); // id 必须是 ULID
    expectUsage(['publish', '--exclude', SESSION_ID]); // 缺 `kind:`
  });

  it('§5.4：publish 不收 --ack-i-checked（Wave 13 汇流拍板删除——它是 force-unlock 专属，publish 侧从无消费实现，传了是 usage 拒绝而不是静默无效）', () => {
    expectUsage(['publish', '--ack-i-checked']);
    // 对照：同款参数在 session force-unlock 上照常合法，防误伤。
    expect(expectInvocation(['session', 'force-unlock', '--ack-i-checked']).session?.action).toBe(
      'force-unlock',
    );
  });
});

describe('§3.1 / §2.1 约定 3：--help / --version 短路', () => {
  it('--help 优先于其它非法参数（帮助必须在判值之前短路）', () => {
    const help = expectOutcome(['check', '--help', '--bogus']);
    expect(help.help, '§3.1：--help 先于参数校验').toBe(true);
    expect(help.version, '§3.1：--help 不是 --version').toBe(false);
    expect(help.invocation, '§3.1：纯文本调用不产生 invocation').toBeUndefined();
  });

  it('裸 --version 是合法调用并返回 { version: true }', () => {
    const version = expectOutcome(['--version']);
    expect(version.version, '§2.1 约定 3：--version 退出码 0').toBe(true);
    expect(version.help).toBe(false);
  });
});

describe('§3.1 --session 的默认值来自 PSB_SESSION_ID', () => {
  it('命令行没给时读环境变量', () => {
    const outcome = parseInvocation(['check'], CWD, { PSB_SESSION_ID: SESSION_ID });
    if (isFailure(outcome)) {
      throw new Error(`环境变量应被接受，实际 ${JSON.stringify(outcome)}`);
    }
    expect(outcome.invocation?.global.session, '§3.1：--session 默认 = PSB_SESSION_ID').toBe(
      SESSION_ID,
    );
  });

  it('命令行优先于环境变量（可覆盖坏掉的环境）', () => {
    const outcome = parseInvocation(['check', '--session', SESSION_ID], CWD, {
      PSB_SESSION_ID: 'NOT-A-ULID',
    });
    if (isFailure(outcome)) {
      throw new Error(`命令行应优先，实际 ${JSON.stringify(outcome)}`);
    }
    expect(outcome.invocation?.global.session).toBe(SESSION_ID);
  });

  it('环境变量值非法时报 usage，并指明来源是环境变量', () => {
    const outcome = parseInvocation(['check'], CWD, { PSB_SESSION_ID: 'NOT-A-ULID' });
    if (!isFailure(outcome)) {
      throw new Error('非法环境变量必须被拒，而不是被当成没有');
    }
    expect(outcome.errorKind, '§3.1：非法 ids 是请求级错误').toBe('usage');
    expect(JSON.stringify(outcome)).toContain('PSB_SESSION_ID');
  });
});
