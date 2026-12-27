/**
 * 存储适配器(ADR-019;现状见 docs/architecture/generation.md):产物落地统一接口。
 * 已实现LocalDiskStorage(本地/生产共享卷);S3协议后端仍为预留接入点。
 * 文件 key 不可变;采纳只改变数据库引用/状态,不移动文件。旧路径保持兼容。
 *
 * 多后端(ADR-025):实现经 createStorage(env) 工厂选择(STORAGE_BACKEND,默认 local);
 * server 与 agent 必须同配,否则产物与元数据落进不同存储。FakeStorage 为单测第二实现,
 * 同时钉住「换后端不需要改业务代码」的抽象完整性。
 */
import { copyFile, mkdir, readFile, rm, writeFile, link, unlink, opendir, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { dirname, join, extname } from "node:path";

export interface FileMetadata { sha256: string; size: number; mime: string }
export interface FileStat { size: number; mime: string; mtimeMs: number; etag: string }
export interface StreamOptions { signal?: AbortSignal; maxBytes?: number }
function fileStat(key: string, size: number, mtimeMs: number): FileStat {
  // key不可变;此ETag标识文件版本,不是供发布manifest使用的内容摘要。
  return { size, mtimeMs, mime: mimeOf(key), etag: `"${createHash('sha256').update(`${key}:${size}:${mtimeMs}`).digest('hex')}"` };
}
export function mimeOf(key: string): string {
  return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.zip': 'application/zip', '.apk': 'application/vnd.android.package-archive', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.woff2': 'font/woff2' } as Record<string,string>)[extname(key).toLowerCase()] ?? 'application/octet-stream';
}
export interface StorageAdapter {
  readonly name: string;
  inspect(key: string): Promise<FileMetadata>;
  stat(key: string): Promise<FileStat>;
  readStream(key: string, range?: { start: number; end: number }): Readable;
  putStream(key: string, body: AsyncIterable<Uint8Array>, options?: StreamOptions): Promise<FileMetadata>;
  cleanupPartials(olderThanMs?: number): Promise<number>;
  listKeys(): AsyncIterable<string>;
  put(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** 保留源 key 的复制,用于引用迁移前的安全采纳。 */
  copy(fromKey: string, toKey: string): Promise<void>;
  /** 旧接口兼容:复制后删除;业务采纳不得调用move,必须保留历史URL。 */
  move(fromKey: string, toKey: string): Promise<void>;
  /** 删除文件(幂等:不存在不报错;资产删除/覆盖清理用) */
  delete(key: string): Promise<void>;
  /** 对外可访问 URL(local=静态路由;S3=公开/CDN 域名) */
  publicUrl(key: string): string;
}

/** 路径穿越守卫:所有实现必须执行(/api/files 直出路由依赖 get 对非法 key 抛错) */
function assertSafeKey(key: string): string {
  if (!key || key.startsWith("/") || key.includes("..") || key.includes("\\") || key.includes("\0")) throw new Error(`非法存储 key: ${key}`);
  return key;
}

export class LocalDiskStorage implements StorageAdapter {
  readonly name = "local-disk";
  constructor(
    private root: string,
    /** 静态文件路由前缀(server 挂 GET /api/files/*) */
    private urlPrefix = "/api/files",
  ) {}

  private path(key: string): string {
    return join(this.root, assertSafeKey(key));
  }

  async stat(key: string): Promise<FileStat> {
    const info = await stat(this.path(key));
    if (!info.isFile()) throw new Error('不是文件');
    return fileStat(key, info.size, info.mtimeMs);
  }
  readStream(key: string, range?: { start: number; end: number }): Readable {
    return createReadStream(this.path(key), range);
  }
  async putStream(key: string, body: AsyncIterable<Uint8Array>, options: StreamOptions = {}): Promise<FileMetadata> {
    const path = this.path(key), tmp = `${path}.${randomUUID()}.partial`;
    await mkdir(dirname(path), { recursive: true });
    const digest = createHash('sha256'); let size = 0;
    const meter = new Transform({ transform(chunk, _encoding, done) {
      size += chunk.length;
      if (options.maxBytes !== undefined && size > options.maxBytes) { done(Object.assign(new Error('文件超过上传上限'), { statusCode: 413 })); return; }
      digest.update(chunk); done(null, chunk);
    } });
    try {
      await pipeline(Readable.from(body), meter, createWriteStream(tmp, { flags: 'wx' }), { signal: options.signal });
      const metadata = { sha256: digest.digest('hex'), size, mime: mimeOf(key) };
      try { await link(tmp, path); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        const existing = await this.inspect(key);
        if (existing.size !== size || existing.sha256 !== metadata.sha256) throw new Error('不可变文件不能覆盖已有内容');
      }
      return metadata;
    } finally { await unlink(tmp).catch(() => {}); }
  }
  async cleanupPartials(olderThanMs = 24 * 60 * 60_000): Promise<number> {
    let count = 0;
    const walk = async (path: string): Promise<void> => {
      let dir; try { dir = await opendir(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
      for await (const entry of dir) {
        if (entry.isSymbolicLink()) continue;
        const child = join(path, entry.name);
        if (entry.isDirectory()) await walk(child);
        else if (entry.isFile() && entry.name.endsWith('.partial') && Date.now() - (await stat(child)).mtimeMs > olderThanMs) { await unlink(child); count++; }
      }
    };
    await walk(this.root); return count;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${randomUUID()}.partial`;
    try {
      await writeFile(tmp, body, { flag: 'wx' });
      try { await link(tmp, p); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const old = await this.inspect(key);
        if (old.size !== body.byteLength || old.sha256 !== createHash('sha256').update(body).digest('hex')) throw new Error('不可变文件不能覆盖已有内容');
      }
    } finally { await unlink(tmp).catch(() => {}); }

  }

  async inspect(key: string): Promise<FileMetadata> {
    const digest = createHash('sha256'); let size = 0;
    for await (const chunk of createReadStream(this.path(key))) { digest.update(chunk); size += chunk.length; }
    return { sha256: digest.digest('hex'), size, mime: mimeOf(key) };
  }
  async *listKeys(): AsyncIterable<string> {
    const walk = async function*(path: string, prefix: string): AsyncIterable<string> {
      let dir; try { dir = await opendir(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e; }
      for await (const entry of dir) {
        if (entry.isSymbolicLink()) continue;
        const key = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) yield* walk(join(path, entry.name), key);
        else if (entry.isFile() && !entry.name.endsWith('.partial')) yield key;
      }
    };
    yield* walk(this.root, '');
  }

  async get(key: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.path(key)));
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const to = this.path(toKey), tmp = `${to}.${randomUUID()}.partial`;
    await mkdir(dirname(to), { recursive: true });
    try {
      await copyFile(this.path(fromKey), tmp);
      try { await link(tmp, to); } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        const [source, target] = await Promise.all([this.inspect(fromKey), this.inspect(toKey)]);
        if (source.sha256 !== target.sha256 || source.size !== target.size) throw new Error('不可变文件不能覆盖已有内容');
      }
    } finally { await unlink(tmp).catch(() => {}); }
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    await this.copy(fromKey, toKey);
    await this.delete(fromKey);
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  publicUrl(key: string): string {
    return `${this.urlPrefix}/${key}`;
  }
}

/** 内存实现:单测/本地无盘环境用;put/get/move/delete 全语义,证明适配器抽象不漏。 */
export class FakeStorage implements StorageAdapter {
  readonly name = "fake";
  private files = new Map<string, Uint8Array>();

  async stat(key: string): Promise<FileStat> { return fileStat(key, (await this.get(key)).length, 0); }
  readStream(key: string, range?: { start: number; end: number }): Readable {
    const self = this;
    return Readable.from((async function*() { const body = await self.get(key); yield range ? body.subarray(range.start, range.end + 1) : body; })());
  }
  async putStream(key: string, body: AsyncIterable<Uint8Array>, options: StreamOptions = {}): Promise<FileMetadata> {
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of body) {
      options.signal?.throwIfAborted(); size += chunk.length;
      if (options.maxBytes !== undefined && size > options.maxBytes) throw Object.assign(new Error('文件超过上传上限'), { statusCode: 413 });
      chunks.push(chunk);
    }
    options.signal?.throwIfAborted(); await this.put(key, Buffer.concat(chunks)); return this.inspect(key);
  }
  async cleanupPartials(): Promise<number> { return 0; }

  async put(key: string, body: Uint8Array): Promise<void> {
    assertSafeKey(key);
    const old = this.files.get(key);
    if (old && (old.length !== body.length || old.some((v, i) => v !== body[i]))) throw new Error('不可变文件不能覆盖已有内容');
    this.files.set(key, body.slice());
  }

  async inspect(key: string): Promise<FileMetadata> {
    const body = await this.get(key);
    return { sha256: createHash('sha256').update(body).digest('hex'), size: body.length, mime: mimeOf(key) };
  }
  async *listKeys(): AsyncIterable<string> { yield* this.files.keys(); }

  async get(key: string): Promise<Uint8Array> {
    const body = this.files.get(assertSafeKey(key));
    if (!body) throw new Error(`存储 key 不存在: ${key}`);
    return body.slice();
  }

  async copy(fromKey: string, toKey: string): Promise<void> { await this.put(toKey, await this.get(fromKey)); }
  async move(fromKey: string, toKey: string): Promise<void> { await this.copy(fromKey, toKey); await this.delete(fromKey); }

  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }

  publicUrl(key: string): string {
    return `fake://${key}`;
  }

  has(key: string): boolean {
    return this.files.has(key);
  }
}

/**
 * 从环境选择存储后端。已实现:local;S3 协议(MinIO/OSS/R2)接入点在此追加 case,
 * 上传/生成/采纳工作流零改动(ADR-025「标准工作流 + 多实现」)。
 * 默认目录沿用两 app 的 cwd 约定(apps/* 下运行 → code/var/storage)。
 */
export function createStorage(env: Record<string, string | undefined> = process.env): StorageAdapter {
  const backend = (env.STORAGE_BACKEND ?? "local").toLowerCase();
  switch (backend) {
    case "local":
      return new LocalDiskStorage(env.STORAGE_DIR ?? join(process.cwd(), "..", "..", "var", "storage"));
    default:
      throw new Error(`未知存储后端 STORAGE_BACKEND=${backend}(已实现:local;S3 系预留尚未接入)`);
  }
}
