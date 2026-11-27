/**
 * 预设主题（规格 §4.4）。基础四套 + 文化主题（T8 起随纹样包逐套加入，见 ./packs）。
 * 色板取自设计稿「长卷主题图鉴」。
 */
import { CULTURE_PRESETS } from "./packs";
import { DEFAULT_THEME, type PlayerKit, type ThemeSpec } from "./schema";

export interface ThemePreset {
  id: string;
  theme: ThemeSpec;
  /**
   * 基础预设自己的播放器版式套装（ADR-061 补充六）；文化预设的套装在纹样包上。
   * 凌波不能有：选凌波存的是「没有主题」，必须保持经典播放器。
   */
  kit?: Partial<PlayerKit>;
  /** 一句话说明，显示在样式面板 */
  summary: string;
  tags: string[];
  /** 基础预设 / 文化主题（带纹样包） */
  group: "base" | "culture";
}

const preset = (id: string, theme: Omit<ThemeSpec, "version" | "source" | "preset">): ThemeSpec => ({
  version: 1,
  source: "preset",
  preset: id,
  ...theme,
});

const BASE_PRESETS: readonly Omit<ThemePreset, "group">[] = [
  {
    id: "lingbo",
    theme: DEFAULT_THEME,
    summary: "和网站同源的浅色主题：白底丝带、蓝青渐变画框、圆角名牌。任何作品都不违和。",
    tags: ["通用", "现代", "浅色"],
  },
  {
    id: "gilt",
    theme: preset("gilt", {
      name: "鎏金",
      mode: "dark",
      palette: {
        bg: "#0a1620",
        ink: "#f2ece0",
        primary: "#efcd85",
        exit: "#c99a48",
        idle: "#4b5970",
        accent: "#f2b768",
      },
      frame: "chamfer",
      plaque: "swallowtail",
      track: { style: "glow", meander: true },
      ending: "medallion",
      marker: "dot",
      backdrop: { cover: 0.55, blur: 18, wash: 0.62, texture: "none" },
      font: "serif",
    }),
    summary: "深色画卷、切角金框、燕尾名牌、花形结局章。适合宫廷、历史、奇幻和群像大戏。",
    tags: ["古风", "史诗", "深色"],
  },
  {
    id: "ink",
    theme: preset("ink", {
      name: "水墨",
      mode: "light",
      palette: {
        bg: "#f2ece0",
        ink: "#2b2622",
        primary: "#2b2622",
        exit: "#5d554d",
        idle: "#9b9284",
        accent: "#b0322a",
      },
      frame: "hairline",
      plaque: "seal",
      track: { style: "ink", meander: false },
      ending: "seal",
      marker: "seal",
      backdrop: { cover: 0.35, blur: 20, wash: 0.8, texture: "mountains" },
      font: "serif",
    }),
    summary: "宣纸底、远山淡墨、细线方框、朱红印章做名牌和结局。适合文艺、古典、留白多的作品。",
    tags: ["文艺", "古典", "浅色"],
  },
  {
    id: "neon",
    theme: preset("neon", {
      name: "霓虹",
      mode: "dark",
      palette: {
        bg: "#0b0c1c",
        ink: "#e6f9ff",
        primary: "#3ee6ff",
        exit: "#9a86ff",
        idle: "#3b3f63",
        accent: "#ff4fd8",
      },
      frame: "glow",
      plaque: "terminal",
      track: { style: "glow", meander: false },
      ending: "hex",
      marker: "cursor",
      backdrop: { cover: 0.4, blur: 14, wash: 0.7, texture: "grid" },
      font: "mono",
    }),
    summary: "深夜底色、透视网格、青色发光轨道、六边形结局章、等宽名牌。适合科幻、都市夜、悬疑。",
    tags: ["科幻", "都市", "深色"],
  },
];

export const PRESETS: readonly ThemePreset[] = [
  ...BASE_PRESETS.map((p) => ({ ...p, group: "base" as const })),
  ...CULTURE_PRESETS.map((c) => ({
    id: c.id,
    group: "culture" as const,
    summary: c.summary,
    tags: c.tags,
    theme: preset(c.id, { ...c.look, name: c.pack.name, ornament: c.pack.id }),
  })),
];

export function getPreset(id: string | undefined): ThemePreset | undefined {
  return PRESETS.find((p) => p.id === id);
}
