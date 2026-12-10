/**
 * 玩家偏好（播放器皮肤执行计划 A8）：音量、静音、界面语言、配音语言。存本机，所有作品共用一份，
 * 与存档、游玩进度分开（键 `actiwave.prefs`）；网页与导出 App 的壳都用 localStorage，重启后保留。
 */
import { useCallback, useEffect, useState } from "react";
import type { DubbingMode } from "@actiwave/runtime-core";
import type { PlayerLocale } from "./i18n";

export interface PlayerPrefs {
  version: 1;
  /** 背景音乐音量 0～1 */
  bgmVolume: number;
  /** 配音音量 0～1 */
  voiceVolume: number;
  muted: boolean;
  /** 界面语言；缺省跟随宿主（网站或 App 按系统语言传入） */
  locale?: PlayerLocale;
  /** 配音语言（ADR-074 第 4 期）：跟随语言（缺省，没有这种语言配音的句子不播）/ 原声（原声配音 + 译文字幕） */
  dubbing?: DubbingMode;
}

export const PREFS_KEY = "actiwave.prefs";
export const DEFAULT_PREFS: PlayerPrefs = { version: 1, bgmVolume: 1, voiceVolume: 1, muted: false };

const volume = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, Math.round(v * 100) / 100)) : fallback);

/** 任何输入都得到合法偏好 */
export function normalizePrefs(input: unknown): PlayerPrefs {
  const v = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: PlayerPrefs = {
    version: 1,
    bgmVolume: volume(v.bgmVolume, DEFAULT_PREFS.bgmVolume),
    voiceVolume: volume(v.voiceVolume, DEFAULT_PREFS.voiceVolume),
    muted: v.muted === true,
  };
  if (v.locale === "zh" || v.locale === "en") out.locale = v.locale;
  if (v.dubbing === "original") out.dubbing = "original";
  return out;
}

/** 偏好的存放处（测试注入内存实现） */
export interface PrefsStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const defaultStore = (): PrefsStore | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // 隐私模式等禁用存储的环境
  }
};

export function loadPrefs(store: PrefsStore | null = defaultStore()): PlayerPrefs {
  try {
    const raw = store?.getItem(PREFS_KEY);
    return raw ? normalizePrefs(JSON.parse(raw)) : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: PlayerPrefs, store: PrefsStore | null = defaultStore()): void {
  try {
    store?.setItem(PREFS_KEY, JSON.stringify(normalizePrefs(prefs)));
  } catch {
    // 配额满或禁用存储：偏好尽力而为
  }
}

/** 播放器里用：首帧取默认值（服务端渲染一致），挂载后读本机；每次修改立即写回 */
export function usePrefs(): [PlayerPrefs, (patch: Partial<PlayerPrefs>) => void] {
  const [prefs, setPrefs] = useState<PlayerPrefs>(DEFAULT_PREFS);
  useEffect(() => setPrefs(loadPrefs()), []);
  const update = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefs((cur) => {
      const next = normalizePrefs({ ...cur, ...patch });
      savePrefs(next);
      return next;
    });
  }, []);
  return [prefs, update];
}
