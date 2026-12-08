/**
 * 作品工作区跟主题（ADR-053 修订，2026-12-08）。
 * 进入一部作品后，创作端的作品页面（含顶栏、侧栏、页脚）把平台层的颜色变量整组换成由主题推导的一组：
 * - 深色主题：底色用主题底色，面板 = 底色 + 7% 白 + 6% 主色（与浮岛夜间同式），主按钮用主题主色。
 * - 浅色主题：底色与面板染一点主题底色，主色一组沿用氛围档推导（resolveTheme().ambient）。
 * 结构、尺寸、状态色色相、焦点环仍属平台层；文字只在对比度不足时沿亮度修正。
 * 装饰与背景图不在这里：只出现在画布里。
 */
import { contrast, ensureContrast, mix } from "./color";
import { avoidDanger, resolveTheme, type TokenMap } from "./derive";
import type { ThemeSpec } from "./schema";

const WHITE = "#ffffff";
const BLACK = "#000000";
/** 主题底色不够暗（或不够亮）时退回平台的夜色 / 日色作底，保证文字对比 */
const PLATFORM_NIGHT_BG = "#0b1524";
const PLATFORM_DAY_BG = "#eef3fa";
/** 平台状态色夜间一组（tokens.css [data-surface="player"]），只做对比度修正 */
/** 平台日间次要文字（tokens.css :root），浅色主题下只做对比度修正 */
const DAY_INK = { dim: "#647187", faint: "#6f7e94" };
const NIGHT_STATE = { success: "#72d5b0", danger: "#ff98a4", warning: "#f0c878" };

export const workspaceIsDark = (theme: ThemeSpec): boolean => theme.mode === "dark";

export function deriveWorkspaceTokens(theme: ThemeSpec): TokenMap {
  return workspaceIsDark(theme) ? nightWorkspace(theme) : dayWorkspace(theme);
}

function nightWorkspace(theme: ThemeSpec): TokenMap {
  const p = theme.palette;
  const bg = contrast(p.bg, WHITE) >= 12 ? p.bg : PLATFORM_NIGHT_BG;
  const primary = avoidDanger(p.primary);
  const solid = mix(mix(bg, WHITE, 0.07), primary, 0.06);
  const solid2 = mix(solid, p.ink, 0.06);
  const ink = ensureContrast(p.ink, solid2, 7);
  const dim = ensureContrast(mix(ink, solid, 0.25), solid2, 4.5);
  const faint = ensureContrast(mix(ink, solid, 0.42), solid2, 4.5);
  const accentInk = ensureContrast(primary, solid2, 4.5);
  const onPrimary = contrast(bg, primary) >= contrast(WHITE, primary) ? ensureContrast(bg, primary, 4.5) : WHITE;
  const line = mix(solid, p.ink, 0.14);
  const tint = mix(solid, primary, 0.18);
  const mistA = mix(solid, primary, 0.05);
  const mistB = mix(solid, p.accent, 0.05);
  return {
    "--bg-abyss": bg,
    "--bg-deep": mix(bg, WHITE, 0.03),
    "--bg-island": solid,
    "--bg-island-2": solid2,
    "--line": line,
    "--line-strong": mix(solid, primary, 0.32),
    "--ink": ink,
    "--ink-dim": dim,
    "--ink-faint": faint,
    "--paper": solid,
    "--surface-muted": solid2,
    "--slate-ink": dim,
    "--wave": primary,
    "--wave-bright": mix(primary, WHITE, 0.3),
    "--wave-deep": mix(primary, bg, 0.2),
    "--action": primary,
    "--action-hover": mix(primary, WHITE, 0.15),
    "--on-wave": onPrimary,
    "--on-accent": onPrimary,
    "--wave-tint": ensureTintText(tint, accentInk),
    "--wave-wash": mix(bg, primary, 0.06),
    "--wave-line": mix(solid, primary, 0.4),
    "--wave-line-strong": mix(solid, primary, 0.55),
    "--wave-ink": accentInk,
    "--wave-ink-mid": accentInk,
    "--wave-ink-soft": ensureContrast(mix(primary, solid, 0.2), solid2, 4.5),
    "--wave-glint": p.accent,
    "--on-glint": ensureContrast(bg, p.accent, 4.5),
    "--grad-brand": `linear-gradient(100deg, ${primary}, ${p.accent})`,
    "--dream": ensureContrast(p.exit, solid2, 4.5),
    "--moon": ensureContrast(p.accent, solid2, 4.5),
    "--mist-blue": mistA,
    "--mist-blue-deep": mix(mistA, BLACK, 0.08),
    "--mist-steel": line,
    "--mist-periwinkle": mistA,
    "--mist-violet": mistB,
    "--mist-violet-deep": mix(mistB, BLACK, 0.08),
    "--mist-line": line,
    "--mist-ink": dim,
    "--mist-ink-soft": faint,
    "--mist-ink-muted": dim,
    "--mist-ink-strong": ink,
    "--mist-ink-slate": dim,
    "--mist-ink-faint": faint,
    "--note-bg": mix(solid, p.accent, 0.12),
    "--note-line": mix(solid, p.accent, 0.35),
    "--note-ink": ensureContrast(p.accent, mix(solid, p.accent, 0.12), 4.5),
    "--success": ensureContrast(NIGHT_STATE.success, solid2, 4.5),
    "--danger": ensureContrast(NIGHT_STATE.danger, solid2, 4.5),
    "--warning": ensureContrast(NIGHT_STATE.warning, solid2, 4.5),
    "--edge": mix(solid, p.ink, 0.45),
    "--edge-faint": line,
    "--shadow-card": "0 8px 24px #00000066",
    "--shadow-pop": "0 18px 60px #00000088",
    "--shadow-tint": BLACK,
  };
}

function dayWorkspace(theme: ThemeSpec): TokenMap {
  const p = theme.palette;
  const tintSource = contrast(p.bg, BLACK) >= 12 ? p.bg : PLATFORM_DAY_BG;
  const { ["--font-title"]: _font, ["--bg-abyss"]: _bg, ...ambient } = resolveTheme(theme).ambient;
  const paper = mix(WHITE, tintSource, 0.18);
  const ink = ensureContrast(p.ink, mix(WHITE, tintSource, 0.6), 7);
  const soft = (t: number) => ensureContrast(mix(ink, paper, t), mix(WHITE, tintSource, 0.6), 4.5);
  return {
    ...ambient,
    "--bg-abyss": mix(WHITE, tintSource, 0.55),
    "--bg-deep": mix(WHITE, tintSource, 0.7),
    "--bg-island": paper,
    "--bg-island-2": mix(WHITE, tintSource, 0.35),
    "--paper": paper,
    "--surface-muted": mix(WHITE, tintSource, 0.6),
    "--line": mix(paper, p.ink, 0.12),
    "--line-strong": mix(paper, p.primary, 0.3),
    "--ink": ink,
    "--ink-dim": ensureContrast(DAY_INK.dim, mix(WHITE, tintSource, 0.6), 4.5),
    "--ink-faint": ensureContrast(DAY_INK.faint, mix(WHITE, tintSource, 0.6), 4.5),
    "--wave-tint": mix(paper, avoidDanger(p.primary), 0.1),
    "--mist-blue": mix(paper, p.primary, 0.06),
    "--mist-blue-deep": mix(paper, p.primary, 0.1),
    "--mist-periwinkle": mix(paper, p.primary, 0.06),
    "--mist-violet": mix(paper, p.accent, 0.06),
    "--mist-violet-deep": mix(paper, p.accent, 0.1),
    "--mist-line": mix(paper, p.ink, 0.1),
    "--mist-steel": mix(paper, p.ink, 0.22),
    "--mist-ink": soft(0.35),
    "--mist-ink-soft": soft(0.4),
    "--mist-ink-muted": soft(0.35),
    "--mist-ink-strong": ink,
    "--mist-ink-slate": soft(0.25),
    "--mist-ink-faint": soft(0.45),
  };
}

/** 选中底色上要放主色文字：底色太接近时把底色往暗处压，而不是改主色 */
function ensureTintText(tint: string, text: string): string {
  let t = tint;
  for (let i = 0; i < 10 && contrast(text, t) < 4.5; i++) t = mix(t, BLACK, 0.12);
  return t;
}
