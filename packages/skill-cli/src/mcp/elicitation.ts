/**
 * MCP Elicitation 能力检测与纯文本编号列表兜底封装（ADR-0111 / Track 1D）。
 *
 * - 当客户端在 `initialize` 声明 `capabilities.elicitation` 时，输出标准结构化 `elicitation/create` 载荷；
 * - 当客户端不支持时，自动退化为结构清晰的纯文本编号选项列表（`1. ...`、`2. ...`），确保多端均可安全完成收敛。
 */

export interface ElicitationOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export interface ElicitationRequestInput {
  readonly title: string;
  readonly prompt: string;
  readonly fieldName?: string;
  readonly options: readonly ElicitationOption[];
  readonly defaultOptionId?: string;
  readonly allowMultiple?: boolean;
}

export interface ElicitationStructuredPayload {
  readonly mode: 'elicitation';
  readonly supportsElicitation: true;
  readonly elicitation: {
    readonly message: string;
    readonly requestedSchema: Record<string, unknown>;
  };
  readonly fallbackText: string;
}

export interface ElicitationTextFallbackPayload {
  readonly mode: 'text-fallback';
  readonly supportsElicitation: false;
  readonly options: readonly ElicitationOption[];
  readonly fallbackText: string;
}

export type ElicitationPayloadResult =
  ElicitationStructuredPayload | ElicitationTextFallbackPayload;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 检测 MCP `initialize` 传入的 `capabilities` 是否声明支持 `elicitation`。 */
export function supportsClientElicitation(capabilities: unknown): boolean {
  if (!isRecord(capabilities)) {
    return false;
  }
  const cap = capabilities['elicitation'];
  return cap !== undefined && cap !== null && cap !== false;
}

/** 从运行时上下文安全读取 `supportsElicitation` 标记，未配置时默认 `false`。 */
export function resolveElicitationSupport(ctx: unknown): boolean {
  if (!isRecord(ctx)) {
    return false;
  }
  return ctx['supportsElicitation'] === true;
}

/** 构造适用于不支持 Elicitation 客户端的纯文本编号选择列表。 */
export function formatNumberedChoicesFallback(input: ElicitationRequestInput): string {
  const lines: string[] = [];
  if (input.title.trim() !== '') {
    lines.push(input.title.trim());
  }
  if (input.prompt.trim() !== '') {
    lines.push(input.prompt.trim());
  }
  lines.push('');
  input.options.forEach((opt, index) => {
    const num = index + 1;
    const isDefault = input.defaultOptionId !== undefined && opt.id === input.defaultOptionId;
    const descPart =
      opt.description !== undefined && opt.description.trim() !== ''
        ? ` - ${opt.description.trim()}`
        : '';
    const defaultTag = isDefault ? ' [默认]' : '';
    lines.push(`${String(num)}. ${opt.label}${descPart}${defaultTag} [id: ${opt.id}]`);
  });
  lines.push('');
  lines.push(
    input.allowMultiple === true
      ? '请回复对应的编号或选项 id，可多选，例如：1, 2'
      : '请回复对应的编号或选项 id，例如：1',
  );
  return lines.join('\n');
}

/**
 * 根据 `supportsElicitation` 生成标准 MCP Elicitation 载荷或纯文本编号兜底文本。
 */
export function buildElicitationPayload(
  input: ElicitationRequestInput,
  supportsElicitation: boolean,
): ElicitationPayloadResult {
  const fallbackText = formatNumberedChoicesFallback(input);
  if (!supportsElicitation) {
    return {
      mode: 'text-fallback',
      supportsElicitation: false,
      options: input.options,
      fallbackText,
    };
  }

  const fieldName =
    input.fieldName !== undefined && input.fieldName.trim() !== ''
      ? input.fieldName.trim()
      : 'choice';
  const enumValues = input.options.map((opt) => opt.id);
  const oneOfEntries = input.options.map((opt) => ({
    const: opt.id,
    title: opt.label,
    ...(opt.description === undefined ? {} : { description: opt.description }),
  }));

  const propertySchema: Record<string, unknown> =
    input.allowMultiple === true
      ? {
          type: 'array',
          title: input.title,
          items: {
            type: 'string',
            enum: enumValues,
            oneOf: oneOfEntries,
          },
          minItems: 1,
          ...(input.defaultOptionId === undefined ? {} : { default: [input.defaultOptionId] }),
        }
      : {
          type: 'string',
          title: input.title,
          enum: enumValues,
          oneOf: oneOfEntries,
          ...(input.defaultOptionId === undefined ? {} : { default: input.defaultOptionId }),
        };

  return {
    mode: 'elicitation',
    supportsElicitation: true,
    elicitation: {
      message: `${input.title}\n${input.prompt}`.trim(),
      requestedSchema: {
        type: 'object',
        properties: {
          [fieldName]: propertySchema,
        },
        required: [fieldName],
      },
    },
    fallbackText,
  };
}
