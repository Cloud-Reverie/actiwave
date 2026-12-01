/**
 * 播放器配色（ADR-053 T5，规格 §2）：标题、选角、对白、选项、菜单、结束画面随主题；
 * 系统层（横屏提示、加载失败、平台署名）不在这里，永远是经典深色。
 *
 * 没有主题（null，即凌波）时返回经典播放器配色，保证存量作品外观不变。
 * 有主题时从 6 个语义色推导：深色主题压暗面板，浅色主题用纸色面板；文字对面板 ≥ 4.5:1。
 */
import { alpha, contrast, ensureContrast, mix, toOklch } from "./color";
import { FONT_STACKS, avoidDanger, endingToneVars, type EndingToneName } from "./derive";
import { DEFAULT_THEME } from "./schema";
import type { ThemeSpec } from "./schema";

export interface PlayerTokens {
  mode: "light" | "dark";
  /** 根背景（纯色） */
  bg: string;
  /** 正文 */
  ink: string;
  /** 次要文字：简介、旁白、选择卡叙述 */
  inkSoft: string;
  /** 弱文字：提示、人物介绍、结局标签 */
  inkMute: string;
  /** 装饰文字：游戏内底部作品名 */
  inkFaint: string;
  /** 悬停选项上的文字 */
  inkStrong: string;
  /** 强调：说话人、选项前缀、主按钮描边、当前开关 */
  hl: string;
  /** 半透明面板（对白框、选择卡、标题面板）的底色，hex */
  surface: string;
  /** 面板透明度加成（浅色主题加厚，压住底下的画面） */
  surfaceBoost: number;
  /** 按钮底与描边的基色，hex（深色主题为白、浅色主题为墨） */
  glass: string;
  /** 投影色 */
  shadow: string;
  /** 直接压在画面上的文字（HUD 提示、作品名）的光晕；经典为 none */
  halo: string;
  titleBg: string;
  selectBg: string;
  endBg: string;
  /** 主按钮、选中选项的填充（形状按钮用，ADR-061）：取强调色，调到与 onAccent ≥ 4.5:1 */
  accent: string;
  /** accent 上的文字：白或黑中对比更高者 */
  onAccent: string;
  /** 无框字幕（subtitle: caption）的文字色 */
  captionInk: string;
  /** 无框字幕的描边 / 光晕色：与 captionInk ≥ 4.5:1，压在任何画面上都读得出 */
  captionEdge: string;
  /**
   * 直接压在画面上的底板（按钮、游戏内控件）的最低不透明度：底色取 surface，叠在最坏的画面
   * （纯白与纯黑里更不利的那个）上，正文仍对它 ≥ 4.5:1。由 overlayAlphaFor 推导，不写经验值
   */
  overlayAlpha: number;
  /** 拍没有背景图时的舞台底 */
  stageBg: string;
  /** 没有封面时标题画面的辉光 */
  coverGlow: string;
  font: string;
}

const WHITE = "#ffffff";
const BLACK = "#000000";
const TEXT_CONTRAST = 4.5;

/** 经典播放器配色（ADR-028 起的深色播放器），无主题作品使用 */
export const CLASSIC_PLAYER: PlayerTokens = {
  mode: "dark",
  bg: "#070d16",
  ink: "#e8ecf1",
  inkSoft: "rgba(232,236,241,.82)",
  inkMute: "rgba(232,236,241,.58)",
  inkFaint: "rgba(232,236,241,.3)",
  inkStrong: WHITE,
  hl: "#7dd3fc",
  accent: "#0e7490",
  onAccent: WHITE,
  captionInk: "#f4f7fa",
  captionEdge: "#05080d",
  overlayAlpha: overlayAlphaFor("#e8ecf1", "#080a10"),
  surface: "#080a10",
  surfaceBoost: 0,
  glass: WHITE,
  shadow: "rgba(0,0,0,.45)",
  halo: "none",
  titleBg: "linear-gradient(160deg,#101a2e 0%,#0a1120 55%,#070d16 100%)",
  selectBg: "linear-gradient(180deg,#101623,#0b0e14)",
  endBg: "linear-gradient(180deg,#0b0e14,#141a26)",
  stageBg: "linear-gradient(180deg,#141e30,#070d16)",
  coverGlow: "radial-gradient(ellipse at 30% 20%,rgba(125,211,252,.18),transparent 55%)",
  font: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif',
};

/**
 * 半透明底板压在画面上时的最低不透明度：底板色 surface 以这个不透明度叠在最坏的画面上，ink 对叠出来的颜色仍 ≥ min。
 * 最坏的画面取纯白与纯黑里更不利的那个。叠色按 sRGB 通道线性插值（与 CSS 半透明叠加一致）；
 * 不透明度越高叠色越接近 surface，对比度单调变化，二分即可。向上取到百分位。
 * ink 对 surface 本身不足 min 时返回 1（配色推导已保证不会发生）。
 */
export function overlayAlphaFor(ink: string, surface: string, min = TEXT_CONTRAST): number {
  let worst = 0;
  for (const footage of [WHITE, BLACK]) {
    if (contrast(ink, footage) >= min && contrast(ink, surface) >= min) continue;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (contrast(ink, mix(footage, surface, mid)) >= min) hi = mid;
      else lo = mid;
    }
    worst = Math.max(worst, hi);
  }
  return Math.min(1, Math.ceil(worst * 100) / 100);
}

/** 彩度很低的主色（墨、灰）不适合做强调，改用强调色（如水墨的朱红） */
const LOW_CHROMA = 0.05;

/**
 * 经典结局页的基调字色（ADR-063 补充一：经典版式没有结局章，基调染在「— 结局 —」标签上）：
 * 好结局用强调字色（说话人同色），普通、坏结局取 endingToneVars 的结局章主色；对播放器底色保证 ≥ 4.5:1。
 * 不设基调返回 undefined（保持现状）
 */
export function endingToneInk(theme: ThemeSpec | null | undefined, tokens: PlayerTokens, tone: EndingToneName | undefined): string | undefined {
  if (!tone) return undefined;
  const color = tone === "good" ? tokens.hl : endingToneVars(theme ?? DEFAULT_THEME, tone)["--sc-accent"]!;
  return ensureContrast(color, tokens.bg, TEXT_CONTRAST);
}

export function derivePlayerTokens(theme: ThemeSpec | null | undefined): PlayerTokens {
  if (!theme) return CLASSIC_PLAYER;
  const { palette } = theme;
  const dark = theme.mode === "dark";
  const bg = palette.bg;
  const primary = avoidDanger(palette.primary);
  // 面板：深色主题比舞台更暗，浅色主题是比舞台更白的纸
  const surface = dark ? mix(bg, BLACK, 0.35) : mix(bg, WHITE, 0.55);
  const ink = ensureContrast(ensureContrast(palette.ink, surface, TEXT_CONTRAST), bg, TEXT_CONTRAST);
  const soft = (t: number, on: string) => ensureContrast(mix(ink, on, t), on, TEXT_CONTRAST);
  const hlBase = toOklch(primary).c < LOW_CHROMA ? palette.accent : primary;
  const hl = ensureContrast(hlBase, surface, TEXT_CONTRAST);
  const onAccent = contrast(WHITE, palette.accent) >= contrast(BLACK, palette.accent) ? WHITE : BLACK;
  const accent = ensureContrast(palette.accent, onAccent, TEXT_CONTRAST);
  // 字幕：深色主题浅字深边，浅色主题深字浅边；边色取舞台底的极端，字色再拉开到 4.5:1
  const captionEdge = dark ? mix(bg, BLACK, 0.75) : mix(bg, WHITE, 0.8);
  const captionInk = ensureContrast(dark ? mix(palette.ink, WHITE, 0.2) : palette.ink, captionEdge, 7);

  return {
    mode: theme.mode,
    bg,
    ink,
    inkSoft: soft(0.18, surface),
    inkMute: soft(0.38, bg),
    inkFaint: alpha(ink, 0.35),
    inkStrong: dark ? WHITE : ink,
    hl,
    accent,
    onAccent,
    captionInk,
    captionEdge,
    overlayAlpha: overlayAlphaFor(ink, surface),
    surface,
    surfaceBoost: dark ? 0 : 0.12,
    glass: dark ? WHITE : palette.ink,
    shadow: dark ? alpha(BLACK, 0.45) : alpha(mix(palette.ink, bg, 0.3), 0.22),
    halo: dark ? `0 1px 3px ${alpha(BLACK, 0.7)}` : `0 0 2px ${alpha(bg, 0.95)}, 0 0 8px ${alpha(bg, 0.9)}`,
    titleBg: dark
      ? `linear-gradient(160deg,${mix(bg, primary, 0.1)} 0%,${bg} 55%,${mix(bg, BLACK, 0.3)} 100%)`
      : `linear-gradient(160deg,${mix(bg, WHITE, 0.5)} 0%,${bg} 55%,${mix(bg, palette.ink, 0.08)} 100%)`,
    selectBg: dark
      ? `linear-gradient(180deg,${mix(bg, WHITE, 0.04)},${mix(bg, BLACK, 0.2)})`
      : `linear-gradient(180deg,${mix(bg, WHITE, 0.4)},${bg})`,
    endBg: dark
      ? `linear-gradient(180deg,${mix(bg, BLACK, 0.2)},${mix(bg, primary, 0.1)})`
      : `linear-gradient(180deg,${bg},${mix(bg, primary, 0.08)})`,
    stageBg: dark
      ? `linear-gradient(180deg,${mix(bg, WHITE, 0.06)},${bg})`
      : `linear-gradient(180deg,${mix(bg, WHITE, 0.4)},${mix(bg, palette.ink, 0.06)})`,
    coverGlow: `radial-gradient(ellipse at 30% 20%,${alpha(hl, dark ? 0.18 : 0.14)},transparent 55%)`,
    font: FONT_STACKS[theme.font],
  };
}

/**
 * 纸面配色（播放器皮肤 B1，player.panel 的 paper / scroll）：纸笺是浅底深字。
 * 浅色主题本来就是纸色面板，原样返回；深色主题把色板的文字色调浅当纸、舞台底当墨，按浅色主题重新推导，
 * 主色与强调色不变（对比度仍由推导保证）。没有主题时纸面版式不会被选中，返回经典配色。
 */
export function derivePaperTokens(theme: ThemeSpec | null | undefined): PlayerTokens {
  if (!theme) return CLASSIC_PLAYER;
  if (theme.mode !== "dark") return derivePlayerTokens(theme);
  const { palette } = theme;
  const paper = mix(mix(palette.ink, WHITE, 0.2), palette.accent, 0.03);
  return derivePlayerTokens({ ...theme, mode: "light", palette: { ...palette, bg: paper, ink: palette.bg } });
}
