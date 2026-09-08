import type { SaveData } from "@actiwave/runtime-core";

/**
 * 存档存储 port(ADR-023/028):平台差异收在壳层。
 * web 默认 localStorage;未来原生壳(Electron/Capacitor)注入文件/云存档实现即可,播放器逻辑零改动。
 */
export interface SaveStorage {
  load(): Promise<SaveData | null> | SaveData | null;
  save(data: SaveData): void | Promise<void>;
  clear(): void | Promise<void>;
}

/** localStorage 实现:key = actiwave.save.{projectId}.{versionTag};versionTag 草稿试玩用 "draft"。 */
export function createLocalStorageSaveStorage(projectId: string, versionTag: string | number): SaveStorage {
  const key = `actiwave.save.${projectId}.${versionTag}`;
  return {
    load(): SaveData | null {
      try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as SaveData) : null;
      } catch {
        return null;
      }
    },
    save(data: SaveData): void {
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch {
        // 隐私模式/配额满:存档尽力而为,不阻塞游玩
      }
    },
    clear(): void {
      try {
        localStorage.removeItem(key);
      } catch {
        // 同上
      }
    },
  };
}
