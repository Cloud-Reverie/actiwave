import { createReadStream } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { crc32 } from "node:zlib";

/**
 * 重写 APK 用的最小 zip 读写(ADR-099)。不用 archiver:APK 要求不压缩的文件按字节对齐
 * (系统直接从安装包里映射读取),archiver 给不了对齐。只支持 zip32——安卓的签名块不支持 zip64。
 */

export interface ZipEntry {
  name: string;
  /** 0 = 不压缩,8 = deflate */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** 压缩后的原始字节在文件里的位置 */
  dataOffset: number;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const EOCD = 0x06054b50;
const MAX_U32 = 0xffffffff;
/** 1981-01-01 00:00:00,与安卓构建工具一致:同样的输入得到同样的包 */
const DOS_DATE = 0x0221;
/** 安卓用来撑对齐的附加字段(zipalign / apksig 都认) */
const ALIGN_EXTRA_ID = 0xd935;

export function readZip(buf: Buffer): ZipEntry[] {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== EOCD) eocd--;
  if (eocd < 0) throw new Error("不是有效的 zip 文件");
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== CENTRAL) throw new Error("zip 目录损坏");
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    entries.push({
      name: buf.toString("utf8", at + 46, at + 46 + nameLen),
      method: buf.readUInt16LE(at + 10),
      crc: buf.readUInt32LE(at + 16),
      compressedSize: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      dataOffset: local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28),
    });
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return entries;
}

/** 不压缩的文件要对齐到几个字节:动态库按 16 KB 内存页(安卓 15 起的新机型),其余 4 字节 */
const alignmentOf = (name: string) => (name.endsWith(".so") ? 16384 : 4);

export class ZipWriter {
  private at = 0;
  private readonly central: Buffer[] = [];
  private constructor(private readonly file: FileHandle) {}

  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, "wx"));
  }

  /** 照搬另一个 zip 里的一项,压缩数据原样带过来 */
  async copy(entry: ZipEntry, source: Buffer): Promise<void> {
    const data = source.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
    const header = await this.begin(entry.name, entry.method);
    await this.write(data);
    await this.end(header, entry.crc, entry.compressedSize, entry.size);
  }

  async addBuffer(name: string, data: Buffer): Promise<void> {
    const header = await this.begin(name, 0);
    await this.write(data);
    await this.end(header, crc32(data), data.length, data.length);
  }

  /** 不压缩地加一个文件,边读边写,不整个读进内存 */
  async addFile(name: string, path: string): Promise<void> {
    const header = await this.begin(name, 0);
    let crc = 0;
    let size = 0;
    for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
      crc = crc32(chunk, crc);
      size += chunk.length;
      await this.write(chunk);
    }
    await this.end(header, crc, size, size);
  }

  /** 写目录、收尾、关文件 */
  async finish(): Promise<void> {
    const start = this.at;
    for (const record of this.central) await this.write(record);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(EOCD, 0);
    eocd.writeUInt16LE(this.central.length, 8);
    eocd.writeUInt16LE(this.central.length, 10);
    eocd.writeUInt32LE(this.at - start, 12);
    eocd.writeUInt32LE(start, 16);
    if (this.central.length > 0xffff) throw new Error("安装包里的文件太多(超过 65535 个)");
    await this.write(eocd);
    await this.file.close();
  }

  async abort(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }

  private async write(data: Buffer): Promise<void> {
    if (this.at + data.length > MAX_U32) throw new Error("作品太大,安装包超过 4 GB,安卓装不了");
    await this.file.write(data, 0, data.length, this.at);
    this.at += data.length;
  }

  private async begin(name: string, method: number): Promise<{ offset: number; name: Buffer; method: number }> {
    const nameBytes = Buffer.from(name, "utf8");
    const offset = this.at;
    const unaligned = offset + 30 + nameBytes.length;
    let extra = Buffer.alloc(0);
    if (method === 0) {
      const alignment = alignmentOf(name);
      // 附加字段:编号 2 + 长度 2 + 对齐值 2 + 补零
      const padding = (alignment - ((unaligned + 6) % alignment)) % alignment;
      extra = Buffer.alloc(6 + padding);
      extra.writeUInt16LE(ALIGN_EXTRA_ID, 0);
      extra.writeUInt16LE(2 + padding, 2);
      extra.writeUInt16LE(alignment, 4);
    }
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL, 0);
    header.writeUInt16LE(method === 0 ? 10 : 20, 4);
    header.writeUInt16LE(0x0800, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(DOS_DATE, 12);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(extra.length, 28);
    await this.write(Buffer.concat([header, nameBytes, extra]));
    return { offset, name: nameBytes, method };
  }

  /** 数据写完才知道校验值和大小:回头补进文件头,再记一条目录 */
  private async end(entry: { offset: number; name: Buffer; method: number }, crc: number, compressedSize: number, size: number): Promise<void> {
    const sizes = Buffer.alloc(12);
    sizes.writeUInt32LE(crc >>> 0, 0);
    sizes.writeUInt32LE(compressedSize, 4);
    sizes.writeUInt32LE(size, 8);
    await this.file.write(sizes, 0, 12, entry.offset + 14);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(entry.method === 0 ? 10 : 20, 6);
    record.writeUInt16LE(0x0800, 8);
    record.writeUInt16LE(entry.method, 10);
    record.writeUInt16LE(DOS_DATE, 14);
    sizes.copy(record, 16);
    record.writeUInt16LE(entry.name.length, 28);
    record.writeUInt32LE(entry.offset, 42);
    this.central.push(Buffer.concat([record, entry.name]));
  }
}
