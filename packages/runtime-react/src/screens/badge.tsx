"use client";
import { getOrnament } from "@actiwave/theme";
import { useStrings } from "../i18n";
import { useSkinInfo } from "../styles-context";
import { glyphPaint, PlayerGlyph } from "./glyph";
import { usePlayerKit } from "./registry";

/** 角标图形按 12 × 12 设计（纹样包 badges），这里按 size 缩放 */
const BADGE_DESIGN = 12;

/**
 * 新内容角标（ADR-061 player.badge）：dot 为强调色圆点（现状的提示点），纹样包追加的取值画纹样（如唐·宫阙的梅花）。
 */
export function NewBadge({ size = 16 }: { size?: number }) {
  const kit = usePlayerKit();
  const { tokens: t, ornament } = useSkinInfo();
  const strings = useStrings();
  const glyph = getOrnament(ornament)?.badges?.[kit.badge];
  const half = size / 2;
  return (
    <svg role="img" aria-label={strings.newContent} width={size} height={size} viewBox={`${-half} ${-half} ${size} ${size}`} style={{ flexShrink: 0, overflow: "visible" }}>
      {glyph ? (
        <PlayerGlyph glyph={glyph} paint={glyphPaint(t, { ground: t.surface, line: t.hl })} transform={`scale(${size / BADGE_DESIGN})`} />
      ) : (
        <circle r={size * 0.28} fill={t.accent} stroke={t.surface} strokeWidth={1.5} />
      )}
    </svg>
  );
}
