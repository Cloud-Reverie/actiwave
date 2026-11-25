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
}

export const LayoutContext = createContext<PlayerLayout>({ compact: false, portraitPhone: false });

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

type Styles = Record<string, React.CSSProperties>;

/** 在基础样式上叠加覆盖(按键浅合并) */
export function mergeStyles(base: Styles, over: Styles): Styles {
  const out: Styles = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = { ...(base[k] ?? {}), ...v };
  return out;
}

/** 紧凑模式覆盖:按手机横屏(约 844×390)设计 */
export const compactOverrides: Styles = {
  titlePanel: { padding: "14px 22px", maxWidth: "min(560px, 86vw)", maxHeight: "86%", overflowY: "auto", borderRadius: 12 },
  gameTitle: { fontSize: 26, letterSpacing: 4, marginBottom: 6 },
  synopsis: { fontSize: 13, lineHeight: 1.6, marginBottom: 12, ...clampLines(3) },
  menu: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10 },
  menuBtn: { minWidth: 140, minHeight: 40, padding: "8px 18px", fontSize: 14, letterSpacing: 2 },

  hud: { top: safe.top("6px"), left: safe.left("10px"), right: safe.right("10px") },
  iconBtn: { width: 40, height: 40, marginLeft: 6 },
  hint: { fontSize: 12, letterSpacing: 1 },
  brand: { display: "none" },

  textbox: { width: "min(860px, 82vw)", bottom: safe.bottom("8px"), padding: "8px 16px", lineHeight: 1.6, fontSize: 14, maxHeight: "38%", overflowY: "auto", borderRadius: 10 },
  narration: { marginBottom: 4 },
  speaker: { marginRight: 6 },

  choiceOverlay: { right: safe.right("12px"), bottom: safe.bottom("10px"), width: "min(400px, 52vw)", maxHeight: "80%", overflowY: "auto" },
  choiceCard: { padding: 10, gap: 8, borderRadius: 12 },
  choiceNarration: { fontSize: 13, lineHeight: 1.5 },
  choiceBox: { gap: 6 },
  choiceBtn: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },
  choiceBtnHover: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },
  choiceBtnLocked: { minHeight: 40, padding: "8px 12px", fontSize: 14, lineHeight: 1.45, borderRadius: 9 },

  selectLayer: { justifyContent: "center", gap: 10, paddingTop: safe.top("44px"), paddingBottom: safe.bottom("8px") },
  selectPrompt: { fontSize: 15, letterSpacing: 2, lineHeight: 1.5, padding: "0 64px", textAlign: "center", ...clampLines(2) },
  candidates: { flexWrap: "nowrap", overflowX: "auto", justifyContent: "safe center", gap: 12, maxWidth: "100%", padding: "4px 16px", scrollSnapType: "x mandatory" },
  candidate: { width: 168, flexShrink: 0, padding: 10, gap: 6, scrollSnapAlign: "center", borderRadius: 12 },
  candidatePortrait: { width: 96, height: 128 },
  candidateName: { fontSize: 16, letterSpacing: 2 },
  candidateIntro: { fontSize: 12, lineHeight: 1.5, ...clampLines(3) },

  endLayer: { gap: 12 },
  endTitle: { fontSize: 30, letterSpacing: 5 },
  sprites: { inset: "0 0 30%" },
};
