"use client";
import type { Glyph, OrnamentPaint, PlayerTokens } from "@actiwave/theme";

/**
 * 播放器里画纹样包图形（ADR-061）：图形的语义色原本对应长卷的 --sc-* 变量，播放器没有那套变量，
 * 这里按播放器配色映射。底色类（plaque-bg 等）跟随所在部件的底色，描边类跟随部件描边。
 */
export interface GlyphColors {
  /** 部件底色：plaque-bg、frame-mat、stage-bg */
  ground: string;
  /** 部件描边：plaque-line、frame-* */
  line: string;
  /** 置灰（未解锁、条件未满足）：除底色外一律换成弱文字色 */
  muted?: boolean;
}

export function glyphPaint(t: PlayerTokens, colors: GlyphColors): (paint: OrnamentPaint) => string {
  return (paint) => {
    if (paint === "stage-bg" || paint === "frame-mat" || paint === "plaque-bg") return colors.ground;
    if (colors.muted) return t.inkFaint;
    switch (paint) {
      case "plaque-line":
      case "frame-a":
      case "frame-b":
      case "frame-c":
        return colors.line;
      case "accent":
      case "accent-soft":
        return t.accent;
      case "on-accent":
        return t.onAccent;
      case "ink":
        return t.ink;
      case "ink-dim":
        return t.inkSoft;
      case "idle":
        return t.inkFaint;
      default:
        // primary 系、exit、glow：强调色
        return t.hl;
    }
  };
}

export function PlayerGlyph({ glyph, paint, transform }: { glyph: Glyph; paint: (p: OrnamentPaint) => string; transform?: string }) {
  return (
    <g transform={transform}>
      {glyph.shapes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          fill={s.fill ? paint(s.fill) : "none"}
          stroke={s.stroke ? paint(s.stroke) : undefined}
          strokeWidth={s.stroke ? (s.width ?? 1) : undefined}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={s.opacity}
        />
      ))}
    </g>
  );
}
