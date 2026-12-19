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

  const body = new ByteWriter();
  const central = new ByteWriter();
  let count = 0;

  for (const entry of entries) {
    const safeName = assertSafeName(entry.name);
    const nameBytes = new TextEncoder().encode(safeName);
    const crc = crc32(entry.data);
    // 小文件 deflate 可能反而变大：变大就退回仅存储（method 0）。
    const deflated = entry.data.length > 0 ? deflateRawSync(entry.data) : new Uint8Array();
    const useDeflate = entry.data.length > 0 && deflated.length < entry.data.length;
    const payload = useDeflate ? deflated : entry.data;
    const method = useDeflate ? 8 : 0;
    const offset = body.byteLength;

    // —— 本地文件头 ——
    body.u32(0x04034b50);
    body.u16(20); // version needed
    body.u16(0x0800); // flags: UTF-8 名字
    body.u16(method);
    body.u16(entry.dosTime);
    body.u16(entry.dosDate);
    body.u32(crc);
    body.u32(payload.length);
    body.u32(entry.data.length);
    body.u16(nameBytes.length);
    body.u16(0); // extra length
    body.raw(nameBytes);
    body.raw(payload);

    // —— 中央目录 ——
    central.u32(0x02014b50);
    central.u16(20); // version made by（保留 FAT/MS-DOS 值，跨平台最稳）
    central.u16(20); // version needed
    central.u16(0x0800);
    central.u16(method);
    central.u16(entry.dosTime);
    central.u16(entry.dosDate);
    central.u32(crc);
    central.u32(payload.length);
    central.u32(entry.data.length);
    central.u16(nameBytes.length);
    central.u16(0); // extra
    central.u16(0); // comment
    central.u16(0); // disk number start
    central.u16(0); // internal attrs
    central.u32(0); // external attrs
    central.u32(offset);
    central.raw(nameBytes);

    count += 1;
  }

  const eocd = new ByteWriter();
  eocd.u32(0x06054b50);
  eocd.u16(0); // disk
  eocd.u16(0); // central dir disk
  eocd.u16(count);
  eocd.u16(count);
  eocd.u32(central.byteLength);
  eocd.u32(body.byteLength);
  eocd.u16(0); // comment length

  return {
    bytes: new ByteWriter().raw(body.concat()).raw(central.concat()).raw(eocd.concat()).concat(),
    entries: count,
  };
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
