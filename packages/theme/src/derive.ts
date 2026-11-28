/**
 * 配色推导与修正（规格 §4.2、§5）。
 * - deriveScrollTokens：内容层变量 --sc-*（长卷、剧情回廊、播放器共用）。
 * - deriveAmbientTokens：氛围档覆盖的平台变量（--wave 系列与 tokens.css「主色」一组）。
 * 推导只用主题的 6 个语义色；亮一档、暗一档在 OKLCH 里算，不采用外部给的变体。
 */
import { adjust, contrast, ensureContrast, fromOklch, hueDistance, mix, toOklch } from "./color";
import type { ThemeSpec } from "./schema";

/** 平台错误红（tokens.css --danger），主色要避让 */
export const PLATFORM_DANGER = "#bd3547";
/** 主色与错误红的最小色相差（度）；彩度很低的主色（墨、灰）不受限 */
const DANGER_HUE_GAP = 28;
const DANGER_MIN_CHROMA = 0.08;
const TEXT_CONTRAST = 4.5;

const WHITE = "#ffffff";

export const FONT_STACKS: Record<ThemeSpec["font"], string> = {
  sans: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "SimSun", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  display: '"Iowan Old Style", Palatino, Georgia, "Songti SC", "STSong", serif',
};

export type TokenMap = Record<`--${string}`, string>;

export interface Correction {
  /** 被修正的变量 */
  token: string;
  from: string;
  to: string;
  reason: "contrast" | "danger-hue";
}

export interface DerivedTheme {
  scroll: TokenMap;
  ambient: TokenMap;
  /** 自动修正记录，样式面板据此提示「N 处文字对比度不足，已自动提亮」 */
  corrections: Correction[];
}

/** 主色避让错误红：色相过近时向远离错误红的方向偏移 */
export function avoidDanger(primary: string): string {
  const p = toOklch(primary);
  const d = toOklch(PLATFORM_DANGER);
  if (p.c < DANGER_MIN_CHROMA || hueDistance(p.h, d.h) >= DANGER_HUE_GAP) return primary;
  const clockwise = ((p.h - d.h + 360) % 360) < 180;
  return fromOklch({ ...p, h: (d.h + (clockwise ? DANGER_HUE_GAP : -DANGER_HUE_GAP) + 360) % 360 });
}

export function resolveTheme(theme: ThemeSpec): DerivedTheme {
  const corrections: Correction[] = [];
  const fix = (token: string, fg: string, bg: string, min = TEXT_CONTRAST) => {
    const out = ensureContrast(fg, bg, min);
    if (out !== fg) corrections.push({ token, from: fg, to: out, reason: "contrast" });
    return out;
  };

  const { palette } = theme;
  const dark = theme.mode === "dark";
  const primary = avoidDanger(palette.primary);
  if (primary !== palette.primary)
    corrections.push({ token: "--sc-primary", from: palette.primary, to: primary, reason: "danger-hue" });

  const bg = palette.bg;
  const p = toOklch(primary);
  const bright = fromOklch({ ...p, l: Math.min(0.97, p.l + 0.1) });
  const deep = fromOklch({ ...p, l: Math.max(0.12, p.l - 0.1) });
  // 画框渐变第二色：主色向青偏转（凌波 #1765dc → #08a8d4）；第三色取强调色
  const frameB = fromOklch({ l: Math.min(0.92, p.l + 0.14), c: p.c * 0.7, h: (p.h - 36 + 360) % 360 });
  const paper = dark ? mix(bg, WHITE, 0.06) : WHITE;
  const plaqueBg = dark ? mix(bg, primary, 0.14) : WHITE;
  const ink = fix("--sc-ink", palette.ink, bg);
  const plaqueInkBase = dark ? palette.ink : adjust(primary, (c) => ({ l: 0.33, c: Math.min(c.c, 0.12) }));

  const scroll: TokenMap = {
    "--sc-stage-bg": bg,
    "--sc-stage-wash": dark ? mix(bg, "#000000", 0.25) : mix(bg, WHITE, 0.7),
    "--sc-ink": ink,
    "--sc-ink-dim": fix("--sc-ink-dim", mix(palette.ink, bg, 0.35), bg),
    "--sc-label": fix("--sc-label", palette.ink, bg),
    "--sc-label-idle": fix("--sc-label-idle", mix(palette.ink, palette.idle, 0.55), bg),
    "--sc-halo": bg,
    "--sc-primary": primary,
    "--sc-primary-bright": bright,
    "--sc-primary-deep": deep,
    "--sc-on-primary": onColor(primary),
    "--sc-exit": palette.exit,
    "--sc-idle": palette.idle,
    "--sc-accent": palette.accent,
    // 印章式名牌、结局章用强调色实底（如水墨的朱红印），其上文字用这个
    "--sc-on-accent": onColor(palette.accent),
    "--sc-accent-soft": dark ? mix(bg, palette.accent, 0.22) : mix(WHITE, palette.accent, 0.08),
    "--sc-frame-a": primary,
    "--sc-frame-b": dark ? bright : frameB,
    "--sc-frame-c": dark ? deep : adjust(palette.accent, (c) => ({ l: Math.min(0.9, c.l + 0.06) })),
    "--sc-frame-mat": paper,
    "--sc-frame-lining": dark ? mix(bg, primary, 0.2) : mix(WHITE, primary, 0.12),
    "--sc-frame-missing": dark ? mix(bg, palette.idle, 0.6) : mix(WHITE, palette.idle, 0.7),
    "--sc-plaque-bg": plaqueBg,
    "--sc-plaque-line": dark ? primary : mix(WHITE, primary, 0.28),
    "--sc-plaque-ink": fix("--sc-plaque-ink", plaqueInkBase, plaqueBg),
    "--sc-pip": primary,
    "--sc-pip-empty": palette.idle,
    "--sc-port": primary,
    "--sc-port-line": paper,
    "--sc-choice-bg": paper,
    "--sc-gate-fill": dark ? mix(bg, palette.accent, 0.22) : mix(WHITE, palette.accent, 0.08),
    "--sc-gate-line": palette.accent,
    "--sc-gate-ink": fix("--sc-gate-ink", palette.accent, bg),
    "--sc-ending-petal": dark ? mix(bg, primary, 0.45) : mix(WHITE, primary, 0.24),
    "--sc-ending-petal-line": dark ? primary : mix(WHITE, primary, 0.5),
    "--sc-ending-core-a": primary,
    "--sc-ending-core-b": dark ? bright : frameB,
    "--sc-glow": primary,
    "--sc-track-core": dark ? mix(primary, WHITE, 0.6) : WHITE,
    "--sc-font": FONT_STACKS[theme.font],
  };

  return { scroll, ambient: ambientTokens(theme, primary, frameB, corrections), corrections };
}

/** 结局基调（与 DSL ShotEnding.tone 同值；主题包不依赖 DSL，这里另写一份） */
export type EndingToneName = "good" | "neutral" | "bad";

/**
 * 结局基调换色（ADR-063）：只覆盖结局章用到的变量，套在结局章外层即可。
 * 好结局与不设用主题原色（返回空）；普通结局取闲置色；坏结局取强调色压暗一档，
 * 这样印章式结局章（本来就用强调色）的好、坏两档也分得开。
 */
export function endingToneVars(theme: ThemeSpec, tone: EndingToneName | undefined): TokenMap {
  if (!tone || tone === "good") return {};
  const dark = theme.mode === "dark";
  const bg = theme.palette.bg;
  const source = toOklch(tone === "neutral" ? theme.palette.idle : theme.palette.accent);
  const base = tone === "bad" ? fromOklch({ ...source, l: Math.max(0.14, source.l - 0.12) }) : fromOklch(source);
  const k = toOklch(base);
  const bright = fromOklch({ ...k, l: Math.min(0.97, k.l + 0.1) });
  const deep = fromOklch({ ...k, l: Math.max(0.12, k.l - 0.1) });
  return {
    "--sc-primary": base,
    "--sc-primary-bright": bright,
    "--sc-primary-deep": deep,
    "--sc-on-primary": onColor(base),
    "--sc-accent": base,
    "--sc-on-accent": onColor(base),
    "--sc-ending-petal": dark ? mix(bg, base, 0.45) : mix(WHITE, base, 0.24),
    "--sc-ending-petal-line": dark ? base : mix(WHITE, base, 0.5),
    "--sc-ending-core-a": base,
    "--sc-ending-core-b": dark ? bright : mix(WHITE, base, 0.55),
    "--sc-glow": base,
  };
}

/** 实色上的文字：白字够 4.5:1 用白，否则用深色 */
function onColor(fill: string): string {
  if (contrast(WHITE, fill) >= TEXT_CONTRAST) return WHITE;
  return ensureContrast(adjust(fill, { l: 0.18 }), fill);
}

function ambientTokens(theme: ThemeSpec, primary: string, frameB: string, corrections: Correction[]): TokenMap {
  // 平台页面始终浅色：主色对白底 ≥ 4.5:1，不足则加深
  const wave = ensureContrast(primary, WHITE);
  if (wave !== primary) corrections.push({ token: "--wave", from: primary, to: wave, reason: "contrast" });
  const w = toOklch(wave);
  const deep = fromOklch({ ...w, l: Math.max(0.15, w.l - 0.05) });
  const bgHue = toOklch(theme.palette.bg);
  const glint = toOklch(frameB);
  const ink = (l: number, c: number) => ensureContrast(fromOklch({ l, c: w.c * c, h: w.h }), mix(WHITE, wave, 0.09));
  return {
    "--wave": wave,
    "--wave-bright": wave,
    "--wave-deep": deep,
    "--on-wave": onColor(wave),
    "--grad-brand": `linear-gradient(100deg, ${wave}, ${frameB})`,
    "--bg-abyss": fromOklch({ l: 0.975, c: Math.min(bgHue.c, 0.01), h: bgHue.h }),
    "--action": wave,
    "--action-hover": deep,
    "--wave-tint": mix(WHITE, wave, 0.09),
    "--wave-wash": mix(WHITE, wave, 0.04),
    "--wave-line": mix(WHITE, wave, 0.36),
    "--wave-line-strong": mix(WHITE, wave, 0.45),
    "--wave-ink": ink(0.5, 0.62),
    "--wave-ink-mid": ink(0.56, 0.6),
    "--wave-ink-soft": ink(0.61, 0.55),
    "--wave-glint": fromOklch({ l: 0.8, c: Math.min(0.14, glint.c + 0.02), h: glint.h }),
    "--on-glint": fromOklch({ l: 0.2, c: 0.04, h: glint.h }),
    "--font-title": FONT_STACKS[theme.font],
  };
}

export const deriveScrollTokens = (theme: ThemeSpec): TokenMap => resolveTheme(theme).scroll;
export const deriveAmbientTokens = (theme: ThemeSpec): TokenMap => resolveTheme(theme).ambient;
