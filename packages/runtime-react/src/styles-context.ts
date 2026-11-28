import { createContext, useContext, useMemo } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { CLASSIC_PLAYER, derivePlayerTokens, normalizeTheme, type PlayerTokens, type ThemeSpec } from "@actiwave/theme";
import { compactOverrides, makePlayerStyles, mergeStyles, type Styles } from "./styles";

/** 当前主题与布局下的样式表（ActiwavePlayer 计算后经 context 下发） */
export const StylesContext = createContext<Styles>(makePlayerStyles(CLASSIC_PLAYER));

export function useS(): Styles {
  return useContext(StylesContext);
}

/**
 * 形状按钮、纹样图形要直接取色（SVG 填充），不走样式表：配色 + 所选纹样包 id（发布包里是冻结键「id@版本」）。
 */
export interface PlayerSkinInfo {
  tokens: PlayerTokens;
  ornament?: string;
  /** 归一化后的主题（结局章等复用长卷部件时要用它的形状与 --sc-* 变量）；无主题为 null */
  theme?: ThemeSpec | null;
}

export const SkinContext = createContext<PlayerSkinInfo>({ tokens: CLASSIC_PLAYER });

export function useSkinInfo(): PlayerSkinInfo {
  return useContext(SkinContext);
}

function useNormalized(theme: PlayBundle["theme"]) {
  return useMemo(() => (theme ? normalizeTheme(theme) : null), [theme]);
}

/** 主题 → 配色与纹样包 */
export function usePlayerSkinInfo(theme: PlayBundle["theme"]): PlayerSkinInfo {
  const normalized = useNormalized(theme);
  return useMemo(() => ({ tokens: derivePlayerTokens(normalized), ornament: normalized?.ornament, theme: normalized }), [normalized]);
}

/** 主题 + 布局 → 样式表；紧凑模式只叠加尺寸覆盖；webFont 是发布包自带的字体（A3b），排在主题字体栈最前 */
export function usePlayerStyles(theme: PlayBundle["theme"], compact: boolean, webFont?: string | null): Styles {
  const normalized = useNormalized(theme);
  const base = useMemo(() => {
    const tokens = derivePlayerTokens(normalized);
    return makePlayerStyles(webFont ? { ...tokens, font: `"${webFont.replace(/["\\]/g, "")}", ${tokens.font}` } : tokens);
  }, [normalized, webFont]);
  return useMemo(() => (compact ? mergeStyles(base, compactOverrides) : base), [base, compact]);
}
