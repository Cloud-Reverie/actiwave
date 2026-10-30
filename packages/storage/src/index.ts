/**
 * 存储适配器(ADR-019 / docs/agents.md §3):产物落地统一接口。
 * dev=LocalDiskStorage(server 本地目录 + 静态路由);prod=S3Storage(MinIO/OSS/R2,S3 协议)。
 * key 语义:`{projectId}/tmp/{...}` 为待采纳稿(生命周期过期),转正 = move 出 tmp。
 *
 * 多后端(ADR-025):实现经 createStorage(env) 工厂选择(STORAGE_BACKEND,默认 local);
 * server 与 agent 必须同配,否则产物与元数据落进不同存储。FakeStorage 为单测第二实现,
 * 同时钉住「换后端不需要改业务代码」的抽象完整性。
 */
import { copyFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export interface StorageAdapter {
  readonly name: string;
  put(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  get(key: string): Promise<Uint8Array>;
  /** 保留源 key 的复制,用于引用迁移前的安全采纳。 */
  copy(fromKey: string, toKey: string): Promise<void>;
  /** 转正:tmp/ 前缀产物移动到正式 key(local=rename;S3=copyObject+delete) */
  move(fromKey: string, toKey: string): Promise<void>;
  /** 删除文件(幂等:不存在不报错;资产删除/覆盖清理用) */
  delete(key: string): Promise<void>;
  /** 对外可访问 URL(local=静态路由;S3=公开/CDN 域名) */
  publicUrl(key: string): string;
}

/** 路径穿越守卫:所有实现必须执行(/api/files 直出路由依赖 get 对非法 key 抛错) */
function assertSafeKey(key: string): string {
  if (key.includes("..")) throw new Error(`非法存储 key: ${key}`);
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

  async put(key: string, body: Uint8Array): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }

  async get(key: string): Promise<Uint8Array> {
    return new Uint8Array(await readFile(this.path(key)));
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const to = this.path(toKey);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(this.path(fromKey), to);
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const to = this.path(toKey);
    await mkdir(dirname(to), { recursive: true });
    await rename(this.path(fromKey), to);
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

  async put(key: string, body: Uint8Array): Promise<void> {
    assertSafeKey(key);
    this.files.set(key, body);
  }

  async get(key: string): Promise<Uint8Array> {
    const body = this.files.get(assertSafeKey(key));
    if (!body) throw new Error(`存储 key 不存在: ${key}`);
    return body;
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const body = await this.get(fromKey);
    this.files.set(assertSafeKey(toKey), body.slice());
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const body = this.files.get(fromKey);
    if (!body) throw new Error(`存储 key 不存在: ${fromKey}`);
    this.files.set(toKey, body);
    this.files.delete(fromKey);
  }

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
