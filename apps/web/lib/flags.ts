"use client";

/**
 * 本地功能开关（只在本机浏览器生效）。
 * - `actiwave.flags.story-scroll`：剧情长卷编辑器（改造方案 T3，T4 验收后删除开关与旧画布）。
 *   打开：在控制台执行 localStorage.setItem("actiwave.flags.story-scroll", "1") 后刷新。
 */
import { useSyncExternalStore } from "react";

export const STORY_SCROLL_FLAG = "actiwave.flags.story-scroll";

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

export function useFlag(key: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => read(key),
    () => false,
  );
}

export const useStoryScrollFlag = () => useFlag(STORY_SCROLL_FLAG);
