"use client";
import { mix, type Glyph, type OrnamentPaint, type PlayerTokens } from "@actiwave/theme";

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

/** 金属色（finish: metal）里被换成渐变的语义色：主色系与部件描边 */
const METAL_PAINTS = new Set<OrnamentPaint>(["primary", "primary-bright", "primary-deep", "plaque-line", "frame-a", "frame-b", "frame-c", "exit", "glow"]);

/**
 * 金属渐变（ADR-072）：亮—本色—暗—本色—亮的横向光带，像抛光的黄铜。坐标用 userSpaceOnUse，
 * 由调用方给出图形里的上下界（水平细线的外接框高为 0，objectBoundingBox 会让它消失）。
 */
export function MetalGradient({ id, color: raw, from, to, dim = 0 }: { id: string; color: string; from: [number, number]; to: [number, number]; dim?: number }) {
  // 部件描边可能带透明度（#rrggbbaa）：光带只取色相明暗，透明度丢掉；dim 把整条光带压暗（铜带、底层）
  const solid = /^#[0-9a-fA-F]{8}$/.test(raw) ? raw.slice(0, 7) : raw;
  const color = dim > 0 ? mix(solid, "#000000", dim) : solid;
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]}>
      <stop offset="0" stopColor={mix(color, "#ffffff", 0.5)} />
      <stop offset="0.3" stopColor={color} />
      <stop offset="0.52" stopColor={mix(color, "#000000", 0.45)} />
      <stop offset="0.7" stopColor={color} />
      <stop offset="1" stopColor={mix(color, "#ffffff", 0.35)} />
    </linearGradient>
  );
}

/** 在 paint 之上把主色系换成金属渐变；置灰时不换 */
export function metalPaint(paint: (p: OrnamentPaint) => string, gradientId: string, muted?: boolean): (p: OrnamentPaint) => string {
  if (muted) return paint;
  return (p) => (METAL_PAINTS.has(p) ? `url(#${gradientId})` : paint(p));
}

/**
 * 画纹样包图形。bevel（金属质感）时每个描边先在下方垫一道暗影、上方压一道细高光，像浮雕的铜件；
 * shadow 与 highlight 是这两道的颜色。
 */
export function PlayerGlyph({ glyph, paint, transform, bevel }: { glyph: Glyph; paint: (p: OrnamentPaint) => string; transform?: string; bevel?: { shadow: string; highlight: string } }) {
  return (
    <g transform={transform}>
      {glyph.shapes.map((s, i) => {
        const width = s.width ?? 1;
        return (
          <g key={i} opacity={s.opacity}>
            {bevel ? <path d={s.d} transform="translate(0,0.9)" fill={s.fill ? bevel.shadow : "none"} stroke={s.stroke ? bevel.shadow : undefined} strokeWidth={s.stroke ? width + 0.6 : undefined} strokeLinecap="round" strokeLinejoin="round" /> : null}
            <path
              d={s.d}
              fill={s.fill ? paint(s.fill) : "none"}
              stroke={s.stroke ? paint(s.stroke) : undefined}
              strokeWidth={s.stroke ? width : undefined}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {bevel && s.stroke ? <path d={s.d} transform="translate(0,-0.45)" fill="none" stroke={bevel.highlight} strokeWidth={Math.max(0.35, width * 0.35)} strokeLinecap="round" strokeLinejoin="round" /> : null}
          </g>
        );
      })}
    </g>
  );
}
