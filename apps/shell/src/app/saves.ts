/**
 * 本机 + 云端同步的存档(ADR-049),实现播放器的 SaveStorage 端口。
 * - 本机:localStorage,键与网站一致 actiwave.save.{projectId}.v{version},另存修改时间。
 * - 云端:登录后读写 /api/users/me/saves/{projectId};读取时取本机与云端中更新的一份(版本须一致),
 *   写入时先落本机、再在后台推送(失败不打断游玩,下次存档再推)。服务端只接受更新的写入。
 */
import { api } from "@actiwave/api/client";
import type { SaveData } from "@actiwave/runtime-core";
import type { SaveStorage } from "@actiwave/runtime-react";
import { getToken } from "./session";

interface LocalEntry {
  data: SaveData;
  updatedAt: string;
}

function readLocal(key: string): LocalEntry | null {
  try {
    const raw = localStorage.getItem(key);
    const meta = localStorage.getItem(`${key}.meta`);
    if (!raw) return null;
    return { data: JSON.parse(raw) as SaveData, updatedAt: meta ?? new Date(0).toISOString() };
  } catch {
    return null;
  }
}

function writeLocal(key: string, entry: LocalEntry): void {
  try {
    localStorage.setItem(key, JSON.stringify(entry.data));
    localStorage.setItem(`${key}.meta`, entry.updatedAt);
  } catch {
    // 配额满:尽力而为
  }
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

export function createSyncedSaveStorage(projectId: string, version: number): SaveStorage {
  const key = `actiwave.save.${projectId}.v${version}`;
  let pushing: Promise<void> | null = null;

  const push = (entry: LocalEntry) => {
    if (!getToken()) return;
    const run = async () => {
      try {
        await api.cloudSavePut(projectId, { version, data: entry.data, clientUpdatedAt: entry.updatedAt });
      } catch {
        // 离线或令牌失效:本机已保存,下次存档再推
      }
    };
    pushing = (pushing ?? Promise.resolve()).then(run);
  };

  return {
    async load(): Promise<SaveData | null> {
      const local = readLocal(key);
      if (!getToken()) return local?.data ?? null;
      const remote = await withTimeout(api.cloudSaveGet(projectId).catch(() => null), 4000);
      const cloud = remote?.save;
      if (cloud && cloud.version === version && (!local || cloud.clientUpdatedAt > local.updatedAt)) {
        const entry = { data: cloud.data as SaveData, updatedAt: cloud.clientUpdatedAt };
        writeLocal(key, entry);
        return entry.data;
      }
      // 本机更新(例如离线时玩过):补推到云端
      if (local && (!cloud || local.updatedAt > cloud.clientUpdatedAt)) push(local);
      return local?.data ?? null;
    },
    save(data: SaveData): void {
      const entry = { data, updatedAt: new Date().toISOString() };
      writeLocal(key, entry);
      push(entry);
    },
    clear(): void {
      try {
        localStorage.removeItem(key);
        localStorage.removeItem(`${key}.meta`);
      } catch {
        // 尽力而为
      }
      if (getToken()) void api.cloudSaveDelete(projectId).catch(() => undefined);
    },
  };
}
