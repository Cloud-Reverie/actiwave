"use client";

/**
 * 只改了查询串的后退、前进不做转场(踩坑 P-132)。
 * next-view-transitions 在每一次 popstate 都开一个页面转场,等路径变了才收尾;
 * 只改查询串时路径不变(分镜页 ?edit= 弹层用浏览器后退关闭),转场一直等到浏览器超时,
 * 这期间页面停在截图上、点什么都没反应。这里在它之前接住这类 popstate,让那一次转场直接完成。
 */
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

export function SearchOnlyPopstateGuard() {
  const pathname = usePathname();
  const current = useRef(pathname);
  current.current = pathname;
  useEffect(() => {
    if (typeof document === "undefined" || !("startViewTransition" in document)) return;
    const onPop = () => {
      if (window.location.pathname !== current.current) return;
      const original = document.startViewTransition;
      const done = Promise.resolve();
      // 只替换这一次派发:库的监听器同步调用它,派发完马上换回来
      document.startViewTransition = ((update?: () => unknown) => {
        void update?.();
        return { ready: done, finished: done, updateCallbackDone: done, skipTransition: () => {}, types: new Set<string>() };
      }) as unknown as typeof document.startViewTransition;
      setTimeout(() => {
        document.startViewTransition = original;
      }, 0);
    };
    // 捕获阶段:排在 next-view-transitions 的监听器前面(两边都挂在 window 上)
    window.addEventListener("popstate", onPop, { capture: true });
    return () => window.removeEventListener("popstate", onPop, { capture: true });
  }, []);
  return null;
}
