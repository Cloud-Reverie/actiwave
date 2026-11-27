"use client";
import { useEffect, type RefObject } from "react";

/**
 * 选项的方向键操作（A5 完成标准）：方向键在可选按钮间移动焦点，回车由原生按钮触发。
 * 焦点不在选项上时（刚出现、鼠标点过画面），第一次按方向键先聚焦第一个可选项；不主动抢焦点，
 * 免得触屏和鼠标用户一出现就看到焦点态。
 */
export function useOptionKeys(container: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const root = container.current;
      if (!root) return;
      const forward = e.key === "ArrowDown" || e.key === "ArrowRight";
      const back = e.key === "ArrowUp" || e.key === "ArrowLeft";
      if (!forward && !back) return;
      const buttons = [...root.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
      if (buttons.length === 0) return;
      e.preventDefault();
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = current < 0 ? 0 : (current + (forward ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next]!.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [container]);
}

/** 入场动画：短促上浮淡入；系统要求减少动效时不做 */
export function useEntrance(target: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const el = target.current;
    if (!enabled || !el || typeof el.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const anim = el.animate(
      [
        { opacity: 0, transform: "translateY(10px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 240, easing: "ease-out" },
    );
    return () => anim.cancel();
  }, [target, enabled]);
}
