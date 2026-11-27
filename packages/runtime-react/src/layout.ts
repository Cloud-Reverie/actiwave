/**
 * 播放器布局适配(ADR-047 手机横屏):
 * - compact:短边 < 500px(手机横屏、小窗口)→ 紧凑排版,收字号/间距、限行、加大触控尺寸
 * - portraitPhone:触屏且竖屏且短边 < 600px → 提示横过来并暂停游戏(App 内已由系统锁横屏,网页才会出现)
 * 安全区(刘海/圆角/横条)用 env(safe-area-inset-*),宿主页需 viewport-fit=cover;桌面上恒为 0。
 */
import { createContext, useContext, useEffect, useState } from "react";

export interface PlayerLayout {
  compact: boolean;
  portraitPhone: boolean;
  /** 静态预览（发布页、样式面板）：不注册全局键盘、不抢焦点、不播入场与氛围动画 */
  preview?: boolean;
}

export const LayoutContext = createContext<PlayerLayout>({ compact: false, portraitPhone: false });

/** 当前是否在静态预览里渲染 */
export const useIsPreview = () => useContext(LayoutContext).preview === true;

function measure(): PlayerLayout {
  if (typeof window === "undefined") return { compact: false, portraitPhone: false };
  const w = window.innerWidth;
  const h = window.innerHeight;
  const short = Math.min(w, h);
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return { compact: short < 500, portraitPhone: coarse && h > w && short < 600 };
}

export function usePlayerLayout(): PlayerLayout {
  const [layout, setLayout] = useState<PlayerLayout>(measure);
  useEffect(() => {
    const update = () => {
      const next = measure();
      setLayout((cur) => (cur.compact === next.compact && cur.portraitPhone === next.portraitPhone ? cur : next));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  return layout;
}

export function useLayout(): PlayerLayout {
  return useContext(LayoutContext);
}

/** 安全区:base 加上对应方向的 inset */
export const safe = {
  top: (base: string) => `calc(${base} + env(safe-area-inset-top, 0px))`,
  right: (base: string) => `calc(${base} + env(safe-area-inset-right, 0px))`,
  bottom: (base: string) => `calc(${base} + env(safe-area-inset-bottom, 0px))`,
  left: (base: string) => `calc(${base} + env(safe-area-inset-left, 0px))`,
};

/** 多行截断(简介、人物介绍) */
export const clampLines = (n: number): React.CSSProperties => ({
  display: "-webkit-box",
  WebkitLineClamp: n,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
});
