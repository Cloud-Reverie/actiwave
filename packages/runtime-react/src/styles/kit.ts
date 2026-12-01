import { alpha, type PlayerTokens } from "@actiwave/theme";

export type Styles = Record<string, React.CSSProperties>;

/** 各页样式共用的取色工具：由主题派生的播放器配色 + 几种半透明叠加 */
export interface StyleKit {
  t: PlayerTokens;
  /** 半透明面板：浅色主题按 surfaceBoost 加厚 */
  veil: (a: number) => string;
  glass: (a: number) => string;
  hl: (a: number) => string;
  /** 压在画面上的文字的光晕（主题没有光晕时为空） */
  overImage: React.CSSProperties;
  /**
   * 直接压在游戏画面上的字（章名、状态提示）：无框字幕同款的字色与描边，纯白、纯黑画面上都有轮廓。
   * overImage 的光晕只够压在标题封面这类已经洗过色的画面上，压在成片上不够（亮画面上章名读不出来）
   */
  overFootage: React.CSSProperties;
  /** 直接压在游戏画面上的底板色（游戏内控件、bar 按钮）：surface 按 overlayAlpha 取不透明度，最坏的画面上正文仍 ≥ 4.5:1 */
  plate: string;
}

/** 无框字幕的描边：四周贴字的实边 + 向下的柔光，压在任何画面上都有轮廓（ADR-061：caption 必须带描边或光晕） */
export const captionHalo = (edge: string) => `0 0 2px ${edge}, 0 0 2px ${edge}, 0 0 3px ${edge}, 0 2px 10px ${alpha(edge, 0.9)}`;

export function styleKit(t: PlayerTokens): StyleKit {
  return {
    t,
    veil: (a) => alpha(t.surface, Math.min(1, a + t.surfaceBoost)),
    glass: (a) => alpha(t.glass, a),
    hl: (a) => alpha(t.hl, a),
    overImage: t.halo === "none" ? {} : { textShadow: t.halo },
    overFootage: { color: t.captionInk, textShadow: captionHalo(t.captionEdge) },
    plate: alpha(t.surface, t.overlayAlpha),
  };
}

/** 在基础样式上叠加覆盖(按键浅合并) */
export function mergeStyles(base: Styles, over: Styles): Styles {
  const out: Styles = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = { ...(base[k] ?? {}), ...v };
  return out;
}
