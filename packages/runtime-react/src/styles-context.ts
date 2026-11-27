import { createContext, useContext, useMemo } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { CLASSIC_PLAYER, derivePlayerTokens, normalizeTheme } from "@actiwave/theme";
import { compactOverrides, makePlayerStyles, mergeStyles, type Styles } from "./styles";

/** 当前主题与布局下的样式表（ActiwavePlayer 计算后经 context 下发） */
export const StylesContext = createContext<Styles>(makePlayerStyles(CLASSIC_PLAYER));

export function useS(): Styles {
  return useContext(StylesContext);
}

/** 主题 + 布局 → 样式表；紧凑模式只叠加尺寸覆盖 */
export function usePlayerStyles(theme: PlayBundle["theme"], compact: boolean): Styles {
  const base = useMemo(() => makePlayerStyles(derivePlayerTokens(theme ? normalizeTheme(theme) : null)), [theme]);
  return useMemo(() => (compact ? mergeStyles(base, compactOverrides) : base), [base, compact]);
}
