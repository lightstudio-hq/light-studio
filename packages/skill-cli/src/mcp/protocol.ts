/**
 * 纯原生标准输入/输出（stdio）JSON-RPC 2.0 协议与帧编解码器（ADR-0103 / D-304）。
 *
 * 兼容两种主流 MCP stdio 传输帧格式：
 * 1. NDJSON（每行一条 JSON-RPC 报文，MCP 2024-11-05 / 2025-03-26 标准）；
 * 2. Content-Length 帧头（`Content-Length: <bytes>\r\n\r\n<json>`）。
 *
 * 严格约束：所有正常回包走受控的 `output` 流；绝不向 `stdout` 写入任何非 JSON-RPC 内容。
 */

export const JSON_RPC_VERSION = '2.0';

export const MAX_FRAME_BUFFER_BYTES = 4 * 1024 * 1024;
export const MAX_NDJSON_LINE_BYTES = 2 * 1024 * 1024;
export const MAX_CONTENT_LENGTH_BYTES = 2 * 1024 * 1024;
export const MAX_CONTENT_LENGTH_HEADER_BYTES = 4 * 1024;

export interface JsonRpcFrameParserOptions {
  readonly maxBufferBytes?: number;
  readonly maxLineBytes?: number;
  readonly maxContentLengthBytes?: number;
  readonly maxHeaderBytes?: number;
}

export const JSON_RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id?: JsonRpcId;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcSuccessResponse {
  readonly jsonrpc: '2.0';
  readonly id: JsonRpcId;
  readonly result: unknown;
}

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcErrorResponse {
  readonly jsonrpc: '2.0';
  readonly id: JsonRpcId;
  readonly error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export type FramingMode = 'ndjson' | 'content-length';

export function formatJsonRpcSuccess(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: JSON_RPC_VERSION,
    id,
    result,
  };
}

export function formatJsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: JSON_RPC_VERSION,
    id,
    error: data === undefined ? { code, message } : { code, message, data },
  };
}

export function encodeJsonRpcFrame(message: JsonRpcResponse, mode: FramingMode): string {
  const json = JSON.stringify(message);
  if (mode === 'content-length') {
    const byteLength = Buffer.byteLength(json, 'utf8');
    return `Content-Length: ${String(byteLength)}\r\n\r\n${json}`;
  }
  return `${json}\n`;
}

export class JsonRpcFrameParser {
  private buffer: Buffer = Buffer.alloc(0);
  private detectedMode: FramingMode | null = null;
  private readonly maxBufferBytes: number;
  private readonly maxLineBytes: number;
  private readonly maxContentLengthBytes: number;
  private readonly maxHeaderBytes: number;

  constructor(options: JsonRpcFrameParserOptions = {}) {
    this.maxBufferBytes = options.maxBufferBytes ?? MAX_FRAME_BUFFER_BYTES;
    this.maxLineBytes = options.maxLineBytes ?? MAX_NDJSON_LINE_BYTES;
    this.maxContentLengthBytes = options.maxContentLengthBytes ?? MAX_CONTENT_LENGTH_BYTES;
    this.maxHeaderBytes = options.maxHeaderBytes ?? MAX_CONTENT_LENGTH_HEADER_BYTES;
  }

  public get framingMode(): FramingMode {
    return this.detectedMode ?? 'ndjson';
  }

  public push(chunk: string | Uint8Array): Array<{
    readonly raw: string;
    readonly mode: FramingMode;
  }> {
    const incoming = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
    if (this.buffer.length + incoming.length > this.maxBufferBytes) {
      this.buffer = Buffer.alloc(0);
      throw new Error(`JSON-RPC frame buffer exceeded ${String(this.maxBufferBytes)} bytes`);
    }
    this.buffer = Buffer.concat([this.buffer, incoming]);
    const frames: Array<{ readonly raw: string; readonly mode: FramingMode }> = [];

    for (;;) {
      this.skipLeadingControlWhitespace();
      if (this.buffer.length === 0) {
        break;
      }

      const contentLengthHeader = this.tryMatchContentLengthHeader();
      if (contentLengthHeader !== null) {
        if (contentLengthHeader === 'incomplete') {
          break;
        }
        const totalNeed = contentLengthHeader.headerEnd + contentLengthHeader.length;
        if (this.buffer.length < totalNeed) {
          break;
        }
        const payload = this.buffer
          .subarray(contentLengthHeader.headerEnd, totalNeed)
          .toString('utf8');
        this.buffer = this.buffer.subarray(totalNeed);
        this.detectedMode ??= 'content-length';
        frames.push({ raw: payload, mode: 'content-length' });
        continue;
      }

      const newlineIndex = this.buffer.indexOf(0x0a);
      if (newlineIndex === -1) {
        if (this.buffer.length > this.maxLineBytes) {
          this.buffer = Buffer.alloc(0);
          throw new Error(`NDJSON line exceeded ${String(this.maxLineBytes)} bytes`);
        }
        break;
      }
      if (newlineIndex > this.maxLineBytes) {
        this.buffer = Buffer.alloc(0);
        throw new Error(`NDJSON line exceeded ${String(this.maxLineBytes)} bytes`);
      }
      const line = this.buffer.subarray(0, newlineIndex).toString('utf8').replace(/\r$/u, '');
      this.buffer = this.buffer.subarray(newlineIndex + 1);
      if (line.trim().length === 0) {
        continue;
      }
      this.detectedMode ??= 'ndjson';
      frames.push({ raw: line, mode: 'ndjson' });
    }

    return frames;
  }

  private skipLeadingControlWhitespace(): void {
    let offset = 0;
    while (offset < this.buffer.length) {
      const byte = this.buffer[offset];
      if (byte === 0x0d || byte === 0x0a) {
        offset += 1;
      } else {
        break;
      }
    }
    if (offset > 0) {
      this.buffer = this.buffer.subarray(offset);
    }
  }

  private tryMatchContentLengthHeader():
    null | 'incomplete' | { readonly headerEnd: number; readonly length: number } {
    const firstByte = this.buffer[0];
    if (
      firstByte === undefined ||
      !((firstByte >= 0x41 && firstByte <= 0x5a) || (firstByte >= 0x61 && firstByte <= 0x7a))
    ) {
      return null;
    }

    const firstNewline = this.buffer.indexOf(0x0a);
    if (firstNewline !== -1) {
      const firstLineHead = this.buffer.subarray(0, Math.min(firstNewline, 128)).toString('ascii');
      if (!/^[A-Za-z][A-Za-z0-9-]*\s*:/u.test(firstLineHead)) {
        return null;
      }
    } else {
      const prefix = this.buffer.subarray(0, Math.min(this.buffer.length, 128)).toString('ascii');
      if (!/^[A-Za-z][A-Za-z0-9-]*\s*:/u.test(prefix)) {
        if (
          /^[A-Za-z][A-Za-z0-9-]*\s*$/u.test(prefix) &&
          this.buffer.length < 64 &&
          this.buffer.length <= this.maxLineBytes
        ) {
          return 'incomplete';
        }
        return null;
      }
    }

    const crlfBoundary = this.buffer.indexOf('\r\n\r\n');
    const lfBoundary = this.buffer.indexOf('\n\n');
    let separatorIndex = -1;
    let separatorLength = 0;
    if (crlfBoundary !== -1 && (lfBoundary === -1 || crlfBoundary < lfBoundary)) {
      separatorIndex = crlfBoundary;
      separatorLength = 4;
    } else if (lfBoundary !== -1) {
      separatorIndex = lfBoundary;
      separatorLength = 2;
    }

    if (separatorIndex === -1) {
      if (this.buffer.length > this.maxHeaderBytes) {
        this.buffer = Buffer.alloc(0);
        throw new Error(`Content-Length header exceeded ${String(this.maxHeaderBytes)} bytes`);
      }
      return 'incomplete';
    }
    if (separatorIndex > this.maxHeaderBytes) {
      this.buffer = Buffer.alloc(0);
      throw new Error(`Content-Length header exceeded ${String(this.maxHeaderBytes)} bytes`);
    }

    const headerText = this.buffer.subarray(0, separatorIndex).toString('ascii');
    const lines = headerText.split(/\r?\n/u);
    let parsedLength: number | null = null;
    for (const rawLine of lines) {
      const colonIndex = rawLine.indexOf(':');
      if (colonIndex === -1) {
        this.buffer = Buffer.alloc(0);
        throw new Error('Malformed Content-Length header block');
      }
      const headerName = rawLine.slice(0, colonIndex).trim();
      if (!/^[A-Za-z][A-Za-z0-9-]*$/u.test(headerName)) {
        this.buffer = Buffer.alloc(0);
        throw new Error('Malformed Content-Length header name');
      }
      if (headerName.toLowerCase() === 'content-length') {
        const valueMatch = /^\s*(\d+)\s*$/u.exec(rawLine.slice(colonIndex + 1));
        if (valueMatch === null) {
          this.buffer = Buffer.alloc(0);
          throw new Error('Invalid Content-Length header value');
        }
        const value = Number.parseInt(valueMatch[1] ?? '', 10);
        if (!Number.isSafeInteger(value) || value < 0) {
          this.buffer = Buffer.alloc(0);
          throw new Error('Invalid Content-Length header value');
        }
        if (parsedLength !== null && parsedLength !== value) {
          this.buffer = Buffer.alloc(0);
          throw new Error('Conflicting duplicate Content-Length headers');
        }
        parsedLength = value;
      }
    }
    if (parsedLength === null) {
      this.buffer = Buffer.alloc(0);
      throw new Error('Missing Content-Length header');
    }
    if (parsedLength > this.maxContentLengthBytes) {
      this.buffer = Buffer.alloc(0);
      throw new Error(
        `Content-Length payload exceeded ${String(this.maxContentLengthBytes)} bytes`,
      );
    }
    return { headerEnd: separatorIndex + separatorLength, length: parsedLength };
  }
}

export function parseJsonRpcMessage(
  raw: string,
):
  | { readonly ok: true; readonly request: JsonRpcRequest }
  | { readonly ok: false; readonly response: JsonRpcErrorResponse } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      response: formatJsonRpcError(
        null,
        JSON_RPC_ERRORS.PARSE_ERROR,
        `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      response: formatJsonRpcError(
        null,
        JSON_RPC_ERRORS.INVALID_REQUEST,
        'JSON-RPC message must be an object',
      ),
    };
  }

  const record = parsed as Record<string, unknown>;
  const hasId = Object.hasOwn(record, 'id');
  const rawId = record['id'];
  const validId =
    !hasId ||
    rawId === null ||
    typeof rawId === 'string' ||
    (typeof rawId === 'number' && Number.isFinite(rawId));
  const id: JsonRpcId =
    rawId === null || typeof rawId === 'string' || typeof rawId === 'number' ? rawId : null;

  if (!validId) {
    return {
      ok: false,
      response: formatJsonRpcError(null, JSON_RPC_ERRORS.INVALID_REQUEST, 'Invalid request id'),
    };
  }

  if (record['jsonrpc'] !== JSON_RPC_VERSION || typeof record['method'] !== 'string') {
    return {
      ok: false,
      response: formatJsonRpcError(
        id,
        JSON_RPC_ERRORS.INVALID_REQUEST,
        'Invalid JSON-RPC 2.0 request envelope',
      ),
    };
  }

  return {
    ok: true,
    request: {
      jsonrpc: JSON_RPC_VERSION,
      ...(hasId ? { id } : {}),
      method: record['method'],
      ...(Object.hasOwn(record, 'params') ? { params: record['params'] } : {}),
    },
  };
}
