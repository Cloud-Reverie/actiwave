/**
 * server 侧存储单例(与 infra/db 同风格,进程一份)。
 * dev:仓库根 var/storage(agent 同目录共享);prod:容器挂 volume。
 * S3/MinIO 适配器接入时只换这里。
 */
import { LocalDiskStorage, type StorageAdapter } from "@actiwave/storage";
import { join } from "node:path";

export const storage: StorageAdapter = new LocalDiskStorage(
  process.env.STORAGE_DIR ?? join(process.cwd(), "..", "..", "var", "storage"),
);
