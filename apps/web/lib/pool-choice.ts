"use client";

/**
 * 创作者手动选的扣费额度池(ADR-085):存在本机(localStorage),同一浏览器里各页、各分镜共用;
 * 不选 = 自动(按挑池顺序选第一个余额足够的)。选的额度池用不了这个技能时服务端照自动挑。
 */
import { useSyncExternalStore } from "react";

const KEY = "actiwave.poolChoice";
const listeners = new Set<() => void>();

function read(): string | undefined {
  try {
    return window.localStorage.getItem(KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

export function setPoolChoice(id: string | undefined) {
  try {
    if (id) window.localStorage.setItem(KEY, id);
    else window.localStorage.removeItem(KEY);
  } catch {
    // 本机存不了就只在这一页生效
  }
  for (const fn of listeners) fn();
}

/** 手动选的额度池类型 id;undefined = 自动 */
export function usePoolChoice(): [string | undefined, (id: string | undefined) => void] {
  const value = useSyncExternalStore(subscribe, read, () => undefined);
  return [value, setPoolChoice];
}
