/**
 * 存储适配器(ADR-019 / docs/agents.md §3):产物落地统一接口。
 * dev=LocalDiskStorage(server 本地目录 + 静态路由);prod=S3Storage(MinIO/OSS/R2,S3 协议)。
 * key 语义:`{projectId}/tmp/{...}` 为待采纳稿(生命周期过期),转正 = move 出 tmp。
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface StorageAdapter {
  readonly name: string;
  put(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** 转正:tmp/ 前缀产物移动到正式 key(local=rename;S3=copyObject+delete) */
  move(fromKey: string, toKey: string): Promise<void>;
  /** 对外可访问 URL(local=静态路由;S3=公开/CDN 域名) */
  publicUrl(key: string): string;
}

export class LocalDiskStorage implements StorageAdapter {
  readonly name = "local-disk";
  constructor(
    private root: string,
    /** 静态文件路由前缀(server 挂 GET /api/files/*) */
    private urlPrefix = "/api/files",
  ) {}

  private path(key: string): string {
    if (key.includes("..")) throw new Error(`非法存储 key: ${key}`);
    return join(this.root, key);
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async get(key: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.path(key)));
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const to = this.path(toKey);
    await mkdir(dirname(to), { recursive: true });
    await rename(this.path(fromKey), to);
  }

  publicUrl(key: string): string {
    return `${this.urlPrefix}/${key}`;
  }
}
