/**
 * `psb mcp` 提供的 6 套结构化摄影师引导 Prompt（ADR-0103 / D-304）。
 */

export interface McpPromptArgument {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
}

export interface McpPromptDefinition {
  readonly name: string;
  readonly description: string;
  readonly arguments?: readonly McpPromptArgument[];
}

export interface McpPromptMessage {
  readonly role: 'user';
  readonly content: { readonly type: 'text'; readonly text: string };
}

interface InternalPromptSpec {
  readonly definition: McpPromptDefinition;
  readonly render: (args: Readonly<Record<string, string>>) => string;
}

const PROMPT_SPECS: readonly InternalPromptSpec[] = [
  {
    definition: {
      name: 'plan-photography-site',
      description: '整站初始化规划：读取现有照片与栏目，输出摄影师可读的站点结构与合集梳理方案。',
      arguments: [
        {
          name: 'focus',
          description: '拍摄题材方向（如街拍、建筑、人像、纪实）。',
          required: false,
        },
      ],
    },
    render: (args) =>
      [
        '请先读取资源 psb://site/taste-profile 与 psb://studio/selection，再依次调用 psb_site_overview、psb_query_library 和 psb_list_pages_and_collections 掌握当前站点、摄影品味与工作台选中项。',
        args['focus'] ? `摄影师主要方向：${args['focus']}。` : '',
        '先不要改动文件，请用通俗中文给出规划：1）未归档照片与画幅分布；2）建议拆分的合集、作品与专题画廊页面；3）先用 psb_discover_blocks（L1）筛选再结合 psb_inspect_block（L2）选定的官方板块组合；4）如后续进入多步编辑，提醒我用 psb_session_control(action="begin") 开始并在结束后调用 psb_session_control(action="end")，暂存模式下需在提案箱审阅采纳。',
      ]
        .filter(Boolean)
        .join('\n'),
  },
  {
    definition: {
      name: 'curate-home-blocks',
      description:
        '按品类挑选并编排首页：先按品味档案与意图筛选候选板块，再精确检查预览并组合首页。',
      arguments: [
        {
          name: 'style',
          description: '偏好的视觉气质（如瑞士高定、极简画廊、暗房叙事）。',
          required: false,
        },
      ],
    },
    render: (args) =>
      [
        '请先读取资源 psb://site/taste-profile 与 psb://studio/selection，再调用 psb_list_pages_and_collections 找到首页 pageId，并用 psb_query_library 查看可展示的作品与封面联系表。',
        '接着先用 psb_discover_blocks（L1，pageKind="home"）筛选 5–8 张候选板块卡，再用 psb_inspect_block（L2）核对选中板块的默认参数、输入槽与双底色预览图。',
        args['style'] ? `期望气质：${args['style']}。` : '',
        '如有多套版式可选，先用 psb_compose_page_blocks(operation="elicit_layout") 或清晰选项向我确认；获准后先调用 psb_session_control(action="begin")，用 psb_compose_page_blocks 编排首页，运行 psb_run_check 与 psb_preview_and_audit(target="page") 检查双视口效果，最后调用 psb_session_control(action="end")（若命中暂存或分级把关，提醒我在提案箱查看并采纳）。',
      ]
        .filter(Boolean)
        .join('\n'),
  },
  {
    definition: {
      name: 'create-series-and-gallery',
      description: '新建专题画廊与组照：将未归档或同主题照片组成系列作品并归入合集。',
      arguments: [{ name: 'topic', description: '专题或组照主题名称。', required: false }],
    },
    render: (args) =>
      [
        '请先读取资源 psb://site/taste-profile 与 psb://studio/selection，再调用 psb_query_library 筛选未归档或同题材照片并查看联系表与不含 GPS 的拍摄参数（严禁猜测或编造未记录的地点）。',
        args['topic'] ? `专题主题参考：${args['topic']}。` : '',
        '请先建议哪些照片适合做单图、哪些适合组成组照以及封面候选；确认后调用 psb_session_control(action="begin")，使用 psb_upsert_works_and_collections 批量创建或更新作品与合集（必要时先 dryRun 预检），再跑 psb_run_check 与 psb_preview_and_audit 验证，最后调用 psb_session_control(action="end")（如写入提案箱，请提示我去提案箱逐项确认）。',
      ]
        .filter(Boolean)
        .join('\n'),
  },
  {
    definition: {
      name: 'audit-multilingual-and-credits',
      description: '检查多语与版权署名准备：核查作品双语说明、缺图、alt 文本与页面署名完整性。',
    },
    render: () =>
      [
        '请先读取资源 psb://site/taste-profile 与 psb://studio/selection，再调用 psb_site_overview、psb_query_library 和 psb_run_check(level="save")。',
        '重点核查：1）哪些作品缺少多语说明、标题是否过长或存在占位文案；2）是否有单张图误建成组照；3）页脚署名、关于页信息与版权水印设置是否完整。',
        '列出清单并给出修改方案；获准后先调用 psb_session_control(action="begin")，使用 psb_update_copy_and_i18n 批量补齐文案，再运行 psb_run_check 与 psb_preview_and_audit 检查四语缺口，最后调用 psb_session_control(action="end")（若生成待审提案，提醒我在提案箱采纳）。',
      ].join('\n'),
  },
  {
    definition: {
      name: 'apply-visual-theme',
      description:
        '改用暗房/瑞士高定/柔弧极简视觉主题：安全切换全站色盘、字体、圆角、按钮套件、字号比例与版权保护。',
      arguments: [
        {
          name: 'mood',
          description: '目标视觉调性（如 darkroom / cinema / paper / pure）。',
          required: false,
        },
      ],
    },
    render: (args) =>
      [
        '请先读取资源 psb://site/taste-profile、psb://studio/selection 和 psb://site/theme-options，再调用 psb_site_overview 查看当前主题与版权保护配置。',
        args['mood'] ? `我倾向的视觉调性：${args['mood']}。` : '',
        '给出 2 组搭配建议（色盘、字体、圆角、按钮套件、字号比例及无损水印或 EXIF 底框选项）；我选定后先调用 psb_session_control(action="begin")，使用 psb_style_and_protection 统一应用，并调用 psb_preview_and_audit(target="page") 与 psb_run_check 核对效果，最后调用 psb_session_control(action="end")（若命中暂存或分级把关，请提示我在提案箱确认）。',
      ]
        .filter(Boolean)
        .join('\n'),
  },
  {
    definition: {
      name: 'pre-publish-site-audit',
      description:
        '发布前全站自检：执行 publish 级严格检查与部署体检，确认零阻断错误后再安全构建或规划发布。',
    },
    render: () =>
      [
        '请先读取资源 psb://site/taste-profile 与 psb://studio/selection，再依次调用 psb_run_check(level="publish")、psb_preview_and_audit(target="page")、psb_deploy_check 和 psb_publish_and_deploy(action="plan")。',
        '若存在阻塞问题（error），请用大白话逐条解释原因和对应作品/页面位置；若全部通过，先向我汇总发布差量与注意事项，确认后再用 psb_session_control(action="begin") -> psb_publish_and_deploy(action="publish") -> psb_session_control(action="end") 执行发布（若命中暂存模式，请提醒我在提案箱清单视图核对后采纳）。',
      ].join('\n'),
  },
];

export const MCP_PROMPTS: readonly McpPromptDefinition[] = PROMPT_SPECS.map(
  (spec) => spec.definition,
);

export function getMcpPrompt(
  name: string,
  rawArgs: unknown,
):
  | {
      readonly ok: true;
      readonly description: string;
      readonly messages: readonly McpPromptMessage[];
    }
  | { readonly ok: false; readonly message: string } {
  const spec = PROMPT_SPECS.find((entry) => entry.definition.name === name);
  if (spec === undefined) {
    return { ok: false, message: `未知 Prompt：${name}` };
  }
  const safeArgs: Record<string, string> = {};
  if (typeof rawArgs === 'object' && rawArgs !== null && !Array.isArray(rawArgs)) {
    for (const [k, v] of Object.entries(rawArgs as Record<string, unknown>)) {
      if (typeof v === 'string') {
        safeArgs[k] = v;
      }
    }
  }
  return {
    ok: true,
    description: spec.definition.description,
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: spec.render(safeArgs),
        },
      },
    ],
  };
}
