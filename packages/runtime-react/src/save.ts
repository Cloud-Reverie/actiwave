import { normalizeProgress, type PlayProgress, type SaveData } from "@actiwave/runtime-core";

/**
 * 存档存储 port(ADR-023/028):平台差异收在壳层。
 * web 默认 localStorage;未来原生壳(Electron/Capacitor)注入文件/云存档实现即可,播放器逻辑零改动。
 */
export interface SaveStorage {
  load(): Promise<SaveData | null> | SaveData | null;
  save(data: SaveData): void | Promise<void>;
  clear(): void | Promise<void>;
  /**
   * 剧情回廊的游玩进度(ADR-053):跨发布版本保留,与自动存档分开;「重新开始」不清除。
   * 缺省时回廊只在本次会话内有效。
   */
  loadProgress?(): Promise<PlayProgress | null> | PlayProgress | null;
  saveProgress?(progress: PlayProgress): void | Promise<void>;
}

/** 本机进度键:不含版本号,重新发布后进度仍在 */
export const progressKeyOf = (projectId: string) => `actiwave.progress.${projectId}`;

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
    loadProgress(): PlayProgress | null {
      try {
        const raw = localStorage.getItem(progressKeyOf(projectId));
        return raw ? normalizeProgress(JSON.parse(raw)) : null;
      } catch {
        return null;
      }
    },
    saveProgress(progress: PlayProgress): void {
      try {
        localStorage.setItem(progressKeyOf(projectId), JSON.stringify(progress));
      } catch {
        // 同上
      }
    },
  };
}

/** 只留在这一次打开里的存档:从某一章开始的试玩用,不碰原来的存档和探索进度 */
export function createMemorySaveStorage(): SaveStorage {
  let save: SaveData | null = null;
  let progress: PlayProgress | null = null;
  return {
    load: () => save,
    save: (data) => void (save = data),
    clear: () => void (save = null),
    loadProgress: () => progress,
    saveProgress: (next) => void (progress = next),
  };
}
