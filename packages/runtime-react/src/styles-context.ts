import { createContext, useContext, useMemo } from "react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { CLASSIC_PLAYER, derivePlayerTokens, getOrnament, normalizeTheme, packFileGroup, packFilesOf, type PlayerGraphics, type PlayerTokens, type ThemeSpec } from "@actiwave/theme";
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
  /** 发布包自带的字体（A3b）；纸面面板重建样式表时要排在字体栈最前 */
  webFont?: string | null;
  /** 发布包里纹样包位图的地址表（素材相对路径 → 地址，ADR-072 补充）；成组取用见 packFileGroup，缺一张就退回矢量 */
  files?: Record<string, string>;
}

export const SkinContext = createContext<PlayerSkinInfo>({ tokens: CLASSIC_PLAYER });

export function useSkinInfo(): PlayerSkinInfo {
  return useContext(SkinContext);
}

/**
 * 纹样包的一组位图（ADR-072 补充）：pick 从包的 player 里挑出这组的外形定义与相对路径表，
 * 返回 [外形定义, 地址表]；包里没有这组、或发布包缺其中任何一张时 undefined（调用方画矢量退路）。
 */
export function usePackArt<A, K extends string>(pick: (p: PlayerGraphics) => A | undefined, rels: (a: A) => Record<K, string>): [A, Record<K, string>] | undefined {
  const { ornament, files } = useSkinInfo();
  const player = getOrnament(ornament)?.player;
  const art = player ? pick(player) : undefined;
  if (art === undefined) return undefined;
  const urls = packFileGroup(files, rels(art));
  return urls ? [art, urls] : undefined;
}

function useNormalized(theme: PlayBundle["theme"]) {
  return useMemo(() => (theme ? normalizeTheme(theme) : null), [theme]);
}

/** 主题 → 配色与纹样包 */
export function usePlayerSkinInfo(theme: PlayBundle["theme"], webFont?: string | null, skin?: unknown): PlayerSkinInfo {
  const normalized = useNormalized(theme);
  const files = useMemo(() => packFilesOf(skin), [skin]);
  return useMemo(
    () => ({ tokens: derivePlayerTokens(normalized), ornament: normalized?.ornament, theme: normalized, webFont, ...(files ? { files } : {}) }),
    [normalized, webFont, files],
  );
}

/** 配色 → 样式表：webFont 排在主题字体栈最前，紧凑模式叠加尺寸覆盖 */
export function buildPlayerStyles(tokens: PlayerTokens, compact: boolean, webFont?: string | null): Styles {
  const base = makePlayerStyles(webFont ? withFont(tokens, webFont) : tokens);
  return compact ? mergeStyles(base, compactOverrides) : base;
}

export function withFont(tokens: PlayerTokens, webFont: string): PlayerTokens {
  return { ...tokens, font: `"${webFont.replace(/["\\]/g, "")}", ${tokens.font}` };
}

/** 主题 + 布局 → 样式表；紧凑模式只叠加尺寸覆盖；webFont 是发布包自带的字体（A3b），排在主题字体栈最前 */
export function usePlayerStyles(theme: PlayBundle["theme"], compact: boolean, webFont?: string | null): Styles {
  const normalized = useNormalized(theme);
  const base = useMemo(() => {
    const tokens = derivePlayerTokens(normalized);
    return makePlayerStyles(webFont ? withFont(tokens, webFont) : tokens);
  }, [normalized, webFont]);
  return useMemo(() => (compact ? mergeStyles(base, compactOverrides) : base), [base, compact]);
}
