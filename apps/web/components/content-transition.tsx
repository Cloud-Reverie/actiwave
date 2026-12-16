"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isCanvasPath } from "@/lib/immersive";

/**
 * 创作端内容区切页动效（ADR-076）：壳（顶栏 / 侧栏 / 底部标签栏）不动，只有内容区有反馈。
 * - 点下站内链接：旧内容整块淡出；新页面没马上到时，内容区顶部再出现一条主题色进度条（延迟出现，快的切换不闪）。
 * - 新页面提交后：内容整块淡入。
 * - 作品主题还没到（data-theme-pending，内容先隐藏）时同样显示进度条，主题到了淡入。
 * - 画布之间的下钻 / 返回（不经链接，走 View Transitions，见 canvas.css）不叠加淡入。
 * - prefers-reduced-motion：旧内容只变淡不淡出，进度条静止，不做淡入。
 */

/** 安全兜底：被取消的跳转（如未保存提示里点了取消）不会让进度条一直挂着 */
const PENDING_TIMEOUT_MS = 10_000;
/** 新内容淡入的时长 */
const FADE_IN_MS = 240;
/** 进度条延迟出现的时长，与 controls.css 里 .nav-progress 的 animation-delay 一致 */
const SHOW_DELAY_MS = 120;
/** 进度条走完到 100% 再淡出的时长，与 controls.css 里 .nav-progress[data-state="done"] 一致 */
const DONE_MS = 320;

const normalize = (p: string) => (p.length > 1 ? p.replace(/\/$/, "") : p);

/** 是否是一次会换页面（pathname 变）的站内左键点击 */
export function navTargetOf(e: MouseEvent, current: string): string | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  const dest = new URL(a.href, location.href);
  if (dest.origin !== location.origin) return null;
  const next = normalize(dest.pathname);
  return next === normalize(current) ? null : next;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type BarState = "idle" | "pending" | "done";

export function useContentTransition(
  mainRef: RefObject<HTMLElement | null>,
  pathname: string,
  themePending: boolean,
) {
  const [navPending, setNavPending] = useState(false);
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  // 这次换页是不是点链接来的（画布下钻走 router.push，不算）
  const viaLink = useRef(false);

  // 冒泡阶段监听：未保存提示（lib/unsaved-changes.ts）在捕获阶段拦下的点击到不了这里
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (!navTargetOf(e, pathRef.current)) return;
      viaLink.current = true;
      setNavPending(true);
      clearTimeout(timer);
      timer = setTimeout(() => setNavPending(false), PENDING_TIMEOUT_MS);
    };
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      clearTimeout(timer);
    };
  }, []);

  // 新页面提交：结束等待，内容淡入
  const prevPath = useRef<string | null>(null);
  const wasHidden = useRef(themePending);
  useLayoutEffect(() => {
    const prev = prevPath.current;
    const changed = prev !== null && prev !== pathname;
    const revealed = wasHidden.current && !themePending;
    prevPath.current = pathname;
    wasHidden.current = themePending;
    const fromLink = viaLink.current;
    if (changed) {
      setNavPending(false);
      viaLink.current = false;
    }
    if (themePending || !(changed || revealed)) return;
    // 画布之间的下钻 / 返回走 View Transitions 的展开 / 收缩，不再叠一层淡入
    if (changed && !fromLink && isCanvasPath(prev) && isCanvasPath(pathname)) return;
    const main = mainRef.current;
    if (!main || prefersReducedMotion() || typeof main.animate !== "function") return;
    // 内容区的直接子元素同一时刻、同一曲线淡入，看起来是整块一起出现；只动透明度不位移
    for (const child of Array.from(main.children)) {
      (child as HTMLElement).animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_IN_MS,
        easing: "cubic-bezier(0.2, 0.6, 0.2, 1)",
      });
    }
  }, [pathname, themePending, mainRef]);

  return { navPending, busy: navPending || themePending };
}

/**
 * 内容区顶部的进度条。固定定位贴在内容区上沿（量 .admin-main 的位置），
 * 不插进 .admin-main 里，免得影响 `.admin-main > …` 的版式规则和主题待定时的隐藏。
 */
export function NavProgress({ busy, anchorRef }: { busy: boolean; anchorRef: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<BarState>("idle");
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const startedAt = useRef(0);

  useLayoutEffect(() => {
    if (busy) {
      const r = anchorRef.current?.getBoundingClientRect();
      if (r) setBox({ left: r.left, top: Math.max(r.top, 0), width: r.width });
      startedAt.current = performance.now();
      setState("pending");
      return;
    }
    // 还没来得及出现就结束了：直接收起，不补一段「走完」动画
    const shown = performance.now() - startedAt.current >= SHOW_DELAY_MS;
    setState((s) => (s === "pending" && shown ? "done" : "idle"));
    const t = setTimeout(() => setState((s) => (s === "done" ? "idle" : s)), DONE_MS);
    return () => clearTimeout(t);
  }, [busy, anchorRef]);

  if (state === "idle" || !box) return null;
  return (
    <div
      className="nav-progress"
      data-state={state}
      role="progressbar"
      aria-label="页面加载中"
      aria-busy={state === "pending"}
      style={{ left: box.left, top: box.top, width: box.width }}
    >
      <span className="nav-progress-bar" />
    </div>
  );
}
