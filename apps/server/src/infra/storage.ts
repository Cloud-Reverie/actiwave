/**
 * server 侧存储单例(与 infra/db 同风格,进程一份)。
 * dev:仓库根 var/storage(agent 同目录共享);prod:容器挂 volume。
 * 后端选择经 createStorage 工厂(ADR-025):STORAGE_BACKEND=local|s3…,agent 侧同配。
 */
import { createStorage, type StorageAdapter } from "@actiwave/storage";

export const storage: StorageAdapter = createStorage(process.env);
