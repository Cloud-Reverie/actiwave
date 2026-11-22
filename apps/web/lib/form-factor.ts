import { useSyncExternalStore } from "react";

/**
 * 屏幕形态分档(ADR-052):按宽 × 高分四档,触屏(pointer: coarse)与档位正交。
 * 布局只用 CSS 媒体查询(styles/form-factors.css 与本文件同一组条件);
 * 这里供行为差异使用(资产栏默认状态、侧栏默认收起、画布默认视图等)。
 */
export type FormFactor = "desktop" | "fold" | "phone-l" | "phone";

export const FORM_FACTOR_QUERIES = {
  /** 手机竖屏(及折叠屏竖握内屏):宽 ≤ 760 */
  phone: "(max-width: 760px)",
  /** 手机横屏:高 ≤ 600 且宽 761–1023 */
  phoneLandscape: "(min-width: 761px) and (max-width: 1023px) and (max-height: 600px)",
  /** 折叠屏 / 平板横屏:宽 761–1199 且高 > 600 */
  fold: "(min-width: 761px) and (max-width: 1199px) and (min-height: 601px)",
  /** 触屏为主 */
  coarse: "(pointer: coarse)",
} as const;

function match(query: string): boolean {
  return typeof window !== "undefined" && window.matchMedia(query).matches;
}

export function currentFormFactor(): FormFactor {
  if (match(FORM_FACTOR_QUERIES.phone)) return "phone";
  if (match(FORM_FACTOR_QUERIES.phoneLandscape)) return "phone-l";
  if (match(FORM_FACTOR_QUERIES.fold)) return "fold";
  return "desktop";
}

/** 导航收进抽屉的档位(手机竖屏 + 手机横屏) */
export function isCompactFormFactor(ff: FormFactor): boolean {
  return ff === "phone" || ff === "phone-l";
}

function subscribe(onChange: () => void) {
  const lists = Object.values(FORM_FACTOR_QUERIES).map((q) => window.matchMedia(q));
  lists.forEach((l) => l.addEventListener("change", onChange));
  return () => lists.forEach((l) => l.removeEventListener("change", onChange));
}

/** 当前档位;服务端渲染与首帧水合按 desktop,挂载后立即校正 */
export function useFormFactor(): FormFactor {
  return useSyncExternalStore(subscribe, currentFormFactor, () => "desktop");
}

/** 是否触屏为主(服务端按 false) */
export function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => match(FORM_FACTOR_QUERIES.coarse),
    () => false,
  );
}
