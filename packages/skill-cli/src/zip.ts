/**
 * 极简 ZIP 打包器（`psb export` 用，ADR-0037 §2.3 ⑬）。
 *
 * 为什么手写：`psb export` 要产出 zip，而 `skill-cli` 不引第三方依赖（AGENTS.md 红线 /
 * 规划清单 §4-12），Node 内置模块里也没有 zip。ZIP 的「仅存储 / deflate」子集很小：
 * 本地文件头 + 数据 + 中央目录 + EOCD，全部小端整数；压缩用 `node:zlib` 的
 * `deflateRawSync`（内置模块，不是依赖），CRC-32 自己查表算。
 *
 * 刻意不做的：ZIP64（产物远小于 4GB）、加密、分卷、目录条目（解压器按路径自动建目录）、
 * 注释。UTF-8 名字标志（bit 11）恒置位——Windows 下中文路径的产物名不乱码。
 */

import type { FileHandle } from 'node:fs/promises';
import { deflateRawSync } from 'node:zlib';

/** CRC-32 查表（IEEE 802.3 多项式，ZIP 规定值）。 */
const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = (CRC_TABLE[(crc ^ (bytes[index] as number)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 小端写入助手：每个条目的头都是一串定宽整数。 */
class ByteWriter {
  private readonly chunks: Uint8Array[] = [];
  private length = 0;

  u16(value: number): this {
    const bytes = new Uint8Array(2);
    bytes[0] = value & 0xff;
    bytes[1] = (value >>> 8) & 0xff;
    return this.push(bytes);
  }

  u32(value: number): this {
    const bytes = new Uint8Array(4);
    bytes[0] = value & 0xff;
    bytes[1] = (value >>> 8) & 0xff;
    bytes[2] = (value >>> 16) & 0xff;
    bytes[3] = (value >>> 24) & 0xff;
    return this.push(bytes);
  }

  raw(bytes: Uint8Array): this {
    return this.push(bytes);
  }

  text(value: string): this {
    return this.push(new TextEncoder().encode(value));
  }

  push(bytes: Uint8Array): this {
    this.chunks.push(bytes);
    this.length += bytes.length;
    return this;
  }

  get byteLength(): number {
    return this.length;
  }

  concat(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  writeInto(target: Uint8Array, startOffset: number): number {
    let offset = startOffset;
    for (const chunk of this.chunks) {
      target.set(chunk, offset);
      offset += chunk.length;
    }
    return offset;
  }
}

const PRECOMPRESSED_ZIP_EXT_RE = /\.(?:avif|webp|jpe?g|png|woff2|gz|zip)$/iu;
const MAX_ZIP32_UINT32 = 0xffffffff;

function writeLocalHeader(
  writer: ByteWriter,
  method: number,
  dosTime: number,
  dosDate: number,
  crc: number,
  compressedSize: number,
  uncompressedSize: number,
  nameBytes: Uint8Array,
): void {
  writer.u32(0x04034b50);
  writer.u16(20);
  writer.u16(0x0800);
  writer.u16(method);
  writer.u16(dosTime);
  writer.u16(dosDate);
  writer.u32(crc);
  writer.u32(compressedSize);
  writer.u32(uncompressedSize);
  writer.u16(nameBytes.length);
  writer.u16(0);
  writer.raw(nameBytes);
}

function writeCentralHeader(
  central: ByteWriter,
  method: number,
  dosTime: number,
  dosDate: number,
  crc: number,
  compressedSize: number,
  uncompressedSize: number,
  nameBytes: Uint8Array,
  offset: number,
): void {
  central.u32(0x02014b50);
  central.u16(20);
  central.u16(20);
  central.u16(0x0800);
  central.u16(method);
  central.u16(dosTime);
  central.u16(dosDate);
  central.u32(crc);
  central.u32(compressedSize);
  central.u32(uncompressedSize);
  central.u16(nameBytes.length);
  central.u16(0);
  central.u16(0);
  central.u16(0);
  central.u16(0);
  central.u32(0);
  central.u32(offset);
  central.raw(nameBytes);
}

function buildEocd(count: number, centralSize: number, centralOffset: number): ByteWriter {
  const eocd = new ByteWriter();
  eocd.u32(0x06054b50);
  eocd.u16(0);
  eocd.u16(0);
  eocd.u16(count);
  eocd.u16(count);
  eocd.u32(centralSize);
  eocd.u32(centralOffset);
  eocd.u16(0);
  return eocd;
}

function encodeZipPayload(
  name: string,
  data: Uint8Array,
): { readonly payload: Uint8Array; readonly method: number } {
  if (data.length === 0 || PRECOMPRESSED_ZIP_EXT_RE.test(name)) {
    return { payload: data, method: 0 };
  }
  const deflated = deflateRawSync(data);
  if (deflated.length < data.length) {
    return { payload: deflated, method: 8 };
  }
  return { payload: data, method: 0 };
}

async function writeAllToHandle(fd: FileHandle, data: Uint8Array): Promise<void> {
  let written = 0;
  while (written < data.byteLength) {
    const result = await fd.write(data, written, data.byteLength - written);
    if (result.bytesWritten <= 0) {
      throw new Error('zip: short write to output handle');
    }
    written += result.bytesWritten;
  }
}

export interface ZipStreamSource {
  readonly name: string;
  readonly readData: () => Promise<Uint8Array>;
  readonly dosDate: number;
  readonly dosTime: number;
}

export interface ZipEntryInput {
  /** zip 内路径，一律 POSIX 正斜杠；不得以 `/` 开头或含 `..`（调用方把关，这里再挡一次）。 */
  readonly name: string;
  readonly data: Uint8Array;
  /** DOS 时间（(year-1980)<<9 | month<<5 | day）。 */
  readonly dosDate: number;
  /** DOS 时间（hour<<11 | minute<<5 | second/2）。 */
  readonly dosTime: number;
}

/** 打包结果：完整 zip 字节与条目数（进 `export` 的 `value.files`）。 */
export interface ZipArchive {
  readonly bytes: Uint8Array;
  readonly entries: number;
}

/** 把一组条目打成一个 zip。名字非法（空、绝对路径、含 `..` 段）直接抛：这是编程错误。 */
export function createZip(entries: readonly ZipEntryInput[]): ZipArchive {
  if (entries.length > 0xffff) {
    throw new Error('zip: too many entries');
  }

  const encoder = new TextEncoder();
  const body = new ByteWriter();
  const central = new ByteWriter();
  let count = 0;

  for (const entry of entries) {
    const safeName = assertSafeName(entry.name);
    const nameBytes = encoder.encode(safeName);
    const crc = crc32(entry.data);
    const { payload, method } = encodeZipPayload(safeName, entry.data);
    const offset = body.byteLength;
    if (
      offset > MAX_ZIP32_UINT32 ||
      payload.length > MAX_ZIP32_UINT32 ||
      entry.data.length > MAX_ZIP32_UINT32
    ) {
      throw new Error('zip: archive exceeds 4 GiB ZIP32 limit');
    }

    writeLocalHeader(
      body,
      method,
      entry.dosTime,
      entry.dosDate,
      crc,
      payload.length,
      entry.data.length,
      nameBytes,
    );
    body.raw(payload);

    writeCentralHeader(
      central,
      method,
      entry.dosTime,
      entry.dosDate,
      crc,
      payload.length,
      entry.data.length,
      nameBytes,
      offset,
    );

    count += 1;
  }

  if (body.byteLength > MAX_ZIP32_UINT32 || central.byteLength > MAX_ZIP32_UINT32) {
    throw new Error('zip: archive exceeds 4 GiB ZIP32 limit');
  }
  const eocd = buildEocd(count, central.byteLength, body.byteLength);
  const totalBytes = body.byteLength + central.byteLength + eocd.byteLength;
  const out = new Uint8Array(totalBytes);
  let pos = body.writeInto(out, 0);
  pos = central.writeInto(out, pos);
  eocd.writeInto(out, pos);

  return {
    bytes: out,
    entries: count,
  };
}

/** 逐条读取并流式写入 FileHandle，避免导出大画廊时把所有文件同时驻留在内存中。 */
export async function writeZipToHandle(
  fd: FileHandle,
  sources: readonly ZipStreamSource[],
): Promise<{ readonly entries: number; readonly bytes: number }> {
  if (sources.length > 0xffff) {
    throw new Error('zip: too many entries');
  }
  const safeNames = sources.map((source) => assertSafeName(source.name));
  const encoder = new TextEncoder();
  const central = new ByteWriter();
  let offset = 0;

  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index]!;
    const safeName = safeNames[index]!;
    const nameBytes = encoder.encode(safeName);
    const data = await source.readData();
    const crc = crc32(data);
    const { payload, method } = encodeZipPayload(safeName, data);
    const localWriter = new ByteWriter();
    writeLocalHeader(
      localWriter,
      method,
      source.dosTime,
      source.dosDate,
      crc,
      payload.length,
      data.length,
      nameBytes,
    );
    const localBytes = localWriter.concat();
    if (
      offset > MAX_ZIP32_UINT32 ||
      payload.length > MAX_ZIP32_UINT32 ||
      data.length > MAX_ZIP32_UINT32 ||
      offset + localBytes.byteLength + payload.byteLength > MAX_ZIP32_UINT32
    ) {
      throw new Error('zip: archive exceeds 4 GiB ZIP32 limit');
    }

    await writeAllToHandle(fd, localBytes);
    if (payload.byteLength > 0) {
      await writeAllToHandle(fd, payload);
    }

    writeCentralHeader(
      central,
      method,
      source.dosTime,
      source.dosDate,
      crc,
      payload.length,
      data.length,
      nameBytes,
      offset,
    );
    offset += localBytes.byteLength + payload.byteLength;
  }

  if (offset > MAX_ZIP32_UINT32 || central.byteLength > MAX_ZIP32_UINT32) {
    throw new Error('zip: archive exceeds 4 GiB ZIP32 limit');
  }
  const centralBytes = central.concat();
  const eocdBytes = buildEocd(sources.length, centralBytes.byteLength, offset).concat();
  await writeAllToHandle(fd, centralBytes);
  await writeAllToHandle(fd, eocdBytes);

  return {
    entries: sources.length,
    bytes: offset + centralBytes.byteLength + eocdBytes.byteLength,
  };
}

export function assertSafeZipEntryName(name: string): string {
  return assertSafeName(name);
}

function assertSafeName(name: string): string {
  const normalized = name.replaceAll('\\', '/');
  if (
    normalized === '' ||
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/u.test(normalized) ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(`zip: unsafe entry name: ${name}`);
  }
  return normalized;
}

/** Date → DOS 日期/时间（ZIP 的本地时字段，秒精度 2 秒步进）。 */
export function dosDateTimeOf(date: Date): { dosDate: number; dosTime: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    dosDate: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
    dosTime: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
  };
}
