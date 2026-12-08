/**
 * 画布浮岛按主题色板着色（ADR-071 补充）。
 * 只推导表面一组：表面、描边、分隔线、悬停、选中态、保存按钮、层级球与进度条底色。
 * 结构、尺寸、图标、文字色相、状态色色相、潮域胶囊、焦点环仍属平台层（tokens.css）；
 * 文字与状态色只在对比度不足时沿亮度修正，色相不变。所有文字对其底色 ≥ 4.5:1。
 */
import { alpha, contrast, ensureContrast, mix } from "./color";
import { avoidDanger, type TokenMap } from "./derive";
import type { ThemeSpec } from "./schema";

export type IslandStage = "day" | "night";

const WHITE = "#ffffff";
const TEXT = 4.5;

/** 平台层的文字与状态色（与 tokens.css [data-stage] 一组同值），着色后只做对比度修正 */
export const ISLAND_PLATFORM_INK: Record<IslandStage, { ink: string; muted: string; ok: string; warn: string }> = {
  day: { ink: "#182337", muted: "#647187", ok: "#187458", warn: "#996207" },
  night: { ink: "#edf3fc", muted: "#b1c0d5", ok: "#72d5b0", warn: "#f0c878" },
};

/** 浮岛明暗：默认跟主题 mode；页面始终浅色的档位（分镜页）传 day */
export const islandStageOf = (theme: ThemeSpec): IslandStage => (theme.mode === "dark" ? "night" : "day");

export function deriveIslandTokens(theme: ThemeSpec, stage: IslandStage = islandStageOf(theme)): TokenMap {
  const night = stage === "night";
  const { palette } = theme;
  const primary = avoidDanger(palette.primary);
  const base = ISLAND_PLATFORM_INK[stage];
  // 夜间底色要够暗：主题是浅色而浮岛被要求夜间时，退回平台夜色作底
  const bg = night && contrast(palette.bg, WHITE) < 7 ? "#17263c" : palette.bg;

  const solid = night ? mix(mix(bg, WHITE, 0.07), primary, 0.06) : mix(WHITE, bg, 0.45);
  const border = mix(solid, primary, 0.32);
  const sep = mix(solid, base.ink, 0.14);
  const hover = mix(solid, base.ink, night ? 0.08 : 0.05);
  const onBg = mix(solid, primary, 0.18);
  const ink = ensureContrast(base.ink, hover, TEXT);
  const muted = ensureContrast(base.muted, hover, TEXT);
  // 存在按钮：主色实底，字用白或主题底色里对比更高的一个
  const saveBg = primary;
  const saveInk = contrast(WHITE, saveBg) >= contrast(bg, saveBg) ? WHITE : bg;

  return {
    "--isl-surface": alpha(solid, night ? 0.95 : 0.94),
    "--isl-solid": solid,
    "--isl-border": border,
    "--isl-sep": sep,
    "--isl-ink": ink,
    "--isl-ink-muted": muted,
    "--isl-hover": hover,
    "--isl-on-bg": onBg,
    "--isl-on-ink": ensureContrast(primary, onBg, TEXT),
    "--isl-save-bg": saveBg,
    "--isl-save-ink": ensureContrast(saveInk, saveBg, TEXT),
    "--isl-ok": ensureContrast(base.ok, solid, TEXT),
    "--isl-warn": ensureContrast(base.warn, solid, TEXT),
    "--isl-ball-bg": night ? hover : solid,
    "--isl-ball-line": border,
    "--isl-ball-ink": muted,
    "--isl-route": mix(solid, primary, 0.45),
    "--isl-track": hover,
    "--isl-fill": primary,
  };
}
