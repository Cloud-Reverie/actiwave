/**
 * 改编译后的 AndroidManifest.xml(二进制 XML,ADR-099)。只做出包要的事:换属性值、加字符串。
 * 不解出成文本再编译回去——那要在镜像里装 aapt2;这里原地改,新字符串加在字符串池末尾,已有的编号都不变。
 *
 * 格式:文件头 → 字符串池 → 资源编号表(属性名 → 系统属性编号)→ 一串节点。
 * 属性 20 字节:命名空间、名字、原文(都是字符串编号,-1 为无)、值的长度 2 + 0 + 类型 1、值 4。
 */

const CHUNK_STRINGS = 0x0001;
const CHUNK_RESOURCE_MAP = 0x0180;
const CHUNK_START_ELEMENT = 0x0102;
const NONE = 0xffffffff;

export const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT = 0x10;

/** 系统属性的编号(android.R.attr),编译后的清单按它认属性 */
export const ATTR = {
  label: 0x01010001,
  icon: 0x01010002,
  name: 0x01010003,
  authorities: 0x01010018,
  screenOrientation: 0x0101001e,
  resource: 0x01010025,
  versionCode: 0x0101021b,
  versionName: 0x0101021c,
} as const;

export interface Attribute {
  /** 没有系统编号的属性(manifest 的 package)用名字认 */
  name: string;
  id: number | undefined;
  type: number;
  data: number;
  /** 字符串类型的值 */
  text: string | undefined;
  setString(value: string): void;
  setInt(value: number): void;
  setReference(resourceId: number): void;
}

export interface Element {
  name: string;
  attributes: Attribute[];
  attr(key: number | string): Attribute | undefined;
}

export class BinaryXml {
  private readonly strings: string[];
  private readonly utf8: boolean;
  /** 字符串池之后的部分,属性原地改 */
  private readonly rest: Buffer;
  readonly elements: Element[] = [];

  constructor(source: Buffer) {
    if (source.readUInt16LE(0) !== 0x0003 || source.readUInt16LE(8) !== CHUNK_STRINGS) throw new Error("不是编译后的 AndroidManifest.xml");
    const pool = source.subarray(8, 8 + source.readUInt32LE(12));
    if (pool.readUInt32LE(12) !== 0) throw new Error("清单的字符串池带样式,不支持");
    this.utf8 = (pool.readUInt32LE(16) & 0x100) !== 0;
    this.strings = readPool(pool, this.utf8);
    this.rest = Buffer.from(source.subarray(8 + pool.length));

    const ids: number[] = [];
    for (let at = 0; at < this.rest.length; at += this.rest.readUInt32LE(at + 4)) {
      const type = this.rest.readUInt16LE(at);
      if (type === CHUNK_RESOURCE_MAP) {
        for (let p = at + 8; p < at + this.rest.readUInt32LE(at + 4); p += 4) ids.push(this.rest.readUInt32LE(p));
      } else if (type === CHUNK_START_ELEMENT) {
        this.elements.push(this.readElement(at + this.rest.readUInt16LE(at + 2), ids));
      }
    }
  }

  find(name: string): Element[] {
    return this.elements.filter((e) => e.name === name);
  }

  toBuffer(): Buffer {
    const pool = writePool(this.strings, this.utf8);
    const head = Buffer.alloc(8);
    head.writeUInt16LE(0x0003, 0);
    head.writeUInt16LE(8, 2);
    head.writeUInt32LE(8 + pool.length + this.rest.length, 4);
    return Buffer.concat([head, pool, this.rest]);
  }

  private readElement(at: number, ids: number[]): Element {
    const { rest, strings } = this;
    const start = at + rest.readUInt16LE(at + 8);
    const size = rest.readUInt16LE(at + 10);
    const attributes = Array.from({ length: rest.readUInt16LE(at + 12) }, (_, i) => this.readAttribute(start + i * size, ids));
    return {
      name: strings[rest.readUInt32LE(at + 4)]!,
      attributes,
      attr: (key) => attributes.find((a) => (typeof key === "number" ? a.id === key : a.id === undefined && a.name === key)),
    };
  }

  private readAttribute(at: number, ids: number[]): Attribute {
    const { rest, strings } = this;
    const nameIndex = rest.readUInt32LE(at + 4);
    const put = (raw: number, type: number, data: number) => {
      rest.writeUInt32LE(raw, at + 8);
      rest.writeUInt8(type, at + 15);
      rest.writeUInt32LE(data >>> 0, at + 16);
    };
    return {
      name: strings[nameIndex]!,
      id: ids[nameIndex] || undefined,
      get type() {
        return rest.readUInt8(at + 15);
      },
      get data() {
        return rest.readUInt32LE(at + 16);
      },
      get text() {
        return rest.readUInt8(at + 15) === TYPE_STRING ? strings[rest.readUInt32LE(at + 16)] : undefined;
      },
      setString: (value) => {
        const index = strings.push(value) - 1;
        put(index, TYPE_STRING, index);
      },
      setInt: (value) => put(NONE, TYPE_INT, value),
      setReference: (resourceId) => put(NONE, TYPE_REFERENCE, resourceId),
    };
  }
}

function readPool(pool: Buffer, utf8: boolean): string[] {
  const data = pool.readUInt32LE(20);
  return Array.from({ length: pool.readUInt32LE(8) }, (_, i) => {
    let at = data + pool.readUInt32LE(28 + i * 4);
    if (utf8) {
      // 先是字符数、再是字节数;超过 127 各占两个字节
      at += pool[at]! & 0x80 ? 2 : 1;
      let bytes = pool[at++]!;
      if (bytes & 0x80) bytes = ((bytes & 0x7f) << 8) | pool[at++]!;
      return pool.toString("utf8", at, at + bytes);
    }
    let units = pool.readUInt16LE(at);
    at += 2;
    if (units & 0x8000) {
      units = ((units & 0x7fff) << 16) | pool.readUInt16LE(at);
      at += 2;
    }
    return pool.toString("utf16le", at, at + units * 2);
  });
}

function writePool(strings: string[], utf8: boolean): Buffer {
  const offsets = Buffer.alloc(strings.length * 4);
  const parts: Buffer[] = [];
  let length = 0;
  strings.forEach((s, i) => {
    offsets.writeUInt32LE(length, i * 4);
    const body = Buffer.from(s, utf8 ? "utf8" : "utf16le");
    const part = utf8
      ? Buffer.concat([utf8Length(s.length), utf8Length(body.length), body, Buffer.alloc(1)])
      : Buffer.concat([utf16Length(s.length), body, Buffer.alloc(2)]);
    parts.push(part);
    length += part.length;
  });
  const tail = Buffer.alloc((4 - (length % 4)) % 4);
  const head = Buffer.alloc(28);
  head.writeUInt16LE(CHUNK_STRINGS, 0);
  head.writeUInt16LE(28, 2);
  head.writeUInt32LE(28 + offsets.length + length + tail.length, 4);
  head.writeUInt32LE(strings.length, 8);
  // 不标「已排序」:新字符串加在末尾,顺序不保证
  head.writeUInt32LE(utf8 ? 0x100 : 0, 16);
  head.writeUInt32LE(28 + offsets.length, 20);
  return Buffer.concat([head, offsets, ...parts, tail]);
}

function utf8Length(n: number): Buffer {
  if (n > 0x7fff) throw new Error("清单里的文字太长");
  return n > 0x7f ? Buffer.from([(n >> 8) | 0x80, n & 0xff]) : Buffer.from([n]);
}

function utf16Length(n: number): Buffer {
  if (n > 0x7fff) throw new Error("清单里的文字太长");
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
