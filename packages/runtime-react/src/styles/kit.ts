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
}

export function styleKit(t: PlayerTokens): StyleKit {
  return {
    t,
    veil: (a) => alpha(t.surface, Math.min(1, a + t.surfaceBoost)),
    glass: (a) => alpha(t.glass, a),
    hl: (a) => alpha(t.hl, a),
    overImage: t.halo === "none" ? {} : { textShadow: t.halo },
  };
}

/** 在基础样式上叠加覆盖(按键浅合并) */
export function mergeStyles(base: Styles, over: Styles): Styles {
  const out: Styles = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = { ...(base[k] ?? {}), ...v };
  return out;
}
