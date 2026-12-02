"use client";
/**
 * 主题背景的其余几层（ADR-068）：远景、光、暗角、浮动、边饰带、四角。底纹仍由 ScrollBackdrop 的纹理画。
 * 编辑器的剧情分支画布与剧情回廊经 ScrollBackdrop 用它，播放器的选角、章节结算、结局页经 PageBackdrop 用它。
 * 颜色全走 --sc-* 变量（外层的 ScrollThemeScope 设好），纹样包没有 stage 时整层不画。
 */
import { getOrnament, STAGE_CANVAS_DIM, STAGE_LAYER_SETS, type Glyph, type PackStage, type PlayerGraphics, type StageLayerSet, type Tile } from "@actiwave/theme";
import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { OrnamentGlyph } from "./parts";

const v = (name: string) => `var(--sc-${name})`;
const FILL: CSSProperties = { position: "absolute", inset: 0, pointerEvents: "none" };
const svgId = (raw: string) => `sc-stage${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;

/** 系统要求减少动效 */
const reducedMotion = () => typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

/** 确定的伪随机：同一序号总是同一位置，截图可复现 */
const unit = (i: number, salt: number) => {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/**
 * children 是底纹（主题纹理），画在远景之后：纹理里的近景剪影（宫殿、浪带、管道）在远景前面，
 * 平铺的微粒、铅条也压在远景上。纹样包没有 stage 时只画底纹。
 */
export function StageLayers({ set, ornament, panorama = false, children }: { set: StageLayerSet; ornament?: string; panorama?: boolean; children?: ReactNode }) {
  const pack = getOrnament(ornament);
  const stage = pack?.stage;
  if (!stage) return <>{children}</>;
  const layers = new Set<string>(STAGE_LAYER_SETS[set]);
  const dim = set === "canvas" ? STAGE_CANVAS_DIM : 1;
  return (
    <div aria-hidden data-stage={set} style={{ ...FILL, overflow: "hidden", borderRadius: "inherit" }}>
      {/* 回廊全景位图是一整幅画，自带天空与光源，远景与光都让给它 */}
      {layers.has("light") && stage.light && !panorama && <StageLight light={stage.light} dim={dim} />}
      {layers.has("far") && stage.far && !panorama && (
        <svg data-stage-far style={FILL} width="100%" height="100%" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMax slice">
          <g opacity={dim}>
            <OrnamentGlyph glyph={stage.far} />
          </g>
        </svg>
      )}
      {children}
      {layers.has("vignette") && (
        <div
          data-stage-vignette
          style={{ ...FILL, background: `radial-gradient(ellipse 78% 72% at 50% 46%, transparent 52%, color-mix(in srgb, ${v("stage-bg")} 70%, transparent) 100%)` }}
        />
      )}
      {layers.has("float") && pack.player?.ambient && <StageFloat ambient={pack.player.ambient} />}
      {layers.has("edge") && stage.edge && <StageEdge tile={stage.edge} />}
      {layers.has("corner") && stage.corner && <StageCorners glyph={stage.corner} />}
    </div>
  );
}

/**
 * 主光源：一团光晕，加几道朝舞台中心散开的光柱和 / 或光源本体（月亮、太阳）。
 * 三者在光心叠加，按比例分 strength，叠在一起最亮处也不超过 strength（纹样包测试按 strength 核对正文对比度）。
 */
function StageLight({ light, dim }: { light: NonNullable<PackStage["light"]>; dim: number }) {
  const id = svgId(useId());
  const rays = light.rays;
  const [glowK, beamK, discK] = rays && light.disc ? [0.3, 0.45, 0.25] : rays ? [0.4, 0.6, 0] : [0.4, 0, 0.6];
  const glow = light.strength * glowK * dim;
  const beam = light.strength * beamK * dim;
  const disc = light.strength * discK * dim;
  const dir = (Math.atan2(350 - light.y, 600 - light.x) * 180) / Math.PI;
  const rayPath = (i: number) => {
    if (!rays) return "";
    const a = ((dir + (rays.count > 1 ? i / (rays.count - 1) - 0.5 : 0) * rays.spread) * Math.PI) / 180;
    const n = { x: -Math.sin(a), y: Math.cos(a) };
    const end = { x: light.x + Math.cos(a) * rays.length, y: light.y + Math.sin(a) * rays.length };
    const w0 = rays.width * 0.25;
    const w1 = rays.width * (0.7 + 0.6 * unit(i, 9));
    const pt = (p: { x: number; y: number }, w: number, s: number) => `${(p.x + n.x * w * s).toFixed(1)},${(p.y + n.y * w * s).toFixed(1)}`;
    return `M${pt(light, w0, -1)}L${pt(light, w0, 1)}L${pt(end, w1, 1)}L${pt(end, w1, -1)}Z`;
  };
  return (
    <svg data-stage-light style={FILL} width="100%" height="100%" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMin slice">
      <defs>
        <radialGradient id={`${id}g`} gradientUnits="userSpaceOnUse" cx={light.x} cy={light.y} r={light.r}>
          <stop offset="0" style={{ stopColor: v(light.paint), stopOpacity: glow }} />
          <stop offset="1" style={{ stopColor: v(light.paint), stopOpacity: 0 }} />
        </radialGradient>
        {rays && (
          <radialGradient id={`${id}r`} gradientUnits="userSpaceOnUse" cx={light.x} cy={light.y} r={rays.length}>
            <stop offset="0" style={{ stopColor: v(light.paint), stopOpacity: beam }} />
            <stop offset="0.55" style={{ stopColor: v(light.paint), stopOpacity: beam * 0.35 }} />
            <stop offset="1" style={{ stopColor: v(light.paint), stopOpacity: 0 }} />
          </radialGradient>
        )}
      </defs>
      <rect x={-600} y={-400} width={2400} height={1500} style={{ fill: `url(#${id}g)` }} />
      {rays && Array.from({ length: rays.count }, (_, i) => <path key={i} d={rayPath(i)} style={{ fill: `url(#${id}r)` }} />)}
      {light.disc && <circle data-stage-disc cx={light.x} cy={light.y} r={light.disc} style={{ fill: v(light.paint), opacity: disc }} />}
    </svg>
  );
}

/** 边饰带：沿上边平铺，下边上下镜像 */
function StageEdge({ tile }: { tile: Tile }) {
  const id = svgId(useId());
  const band = (bottom: boolean) => (
    <svg
      data-stage-edge={bottom ? "bottom" : "top"}
      width="100%"
      height={tile.h}
      style={{ position: "absolute", left: 0, right: 0, [bottom ? "bottom" : "top"]: 0, transform: bottom ? "scaleY(-1)" : undefined, pointerEvents: "none" }}
    >
      <defs>
        <pattern id={`${id}${bottom ? "b" : "t"}`} width={tile.w} height={tile.h} patternUnits="userSpaceOnUse">
          <OrnamentGlyph glyph={tile} />
        </pattern>
      </defs>
      <rect width="100%" height={tile.h} style={{ fill: `url(#${id}${bottom ? "b" : "t"})` }} />
    </svg>
  );
  return (
    <>
      {band(false)}
      {band(true)}
    </>
  );
}

/** 四角的大角花：左上原样，其余镜像；随画面宽度在 72～150 像素之间缩放 */
function StageCorners({ glyph }: { glyph: Glyph }) {
  const size = "clamp(72px, 11vw, 150px)";
  const corners: [string, CSSProperties][] = [
    ["tl", { left: 0, top: 0 }],
    ["tr", { right: 0, top: 0, transform: "scaleX(-1)" }],
    ["bl", { left: 0, bottom: 0, transform: "scaleY(-1)" }],
    ["br", { right: 0, bottom: 0, transform: "scale(-1,-1)" }],
  ];
  return (
    <>
      {corners.map(([key, pos]) => (
        <svg key={key} data-stage-corner={key} viewBox="0 0 150 150" style={{ position: "absolute", width: size, height: size, overflow: "visible", pointerEvents: "none", ...pos }}>
          <OrnamentGlyph glyph={glyph} />
        </svg>
      ))}
    </>
  );
}

/**
 * 浮动：纹样包的氛围粒子（深海的气泡）低速常驻，比选择时的氛围更少、更慢；
 * 只动 transform 与 opacity，减少动效时整层不画。
 */
function StageFloat({ ambient }: { ambient: NonNullable<PlayerGraphics["ambient"]> }) {
  const box = useRef<HTMLDivElement | null>(null);
  const count = Math.min(10, ambient.count);
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const anims = [...root.children].map((child, i) => {
      const el = child as HTMLElement;
      if (typeof el.animate !== "function") return null;
      const dur = 18_000 + unit(i, 3) * 12_000;
      const drift = ambient.motion === "rise" ? -36 : ambient.motion === "fall" ? 36 : 0;
      const frames: Keyframe[] =
        ambient.motion === "twinkle"
          ? [{ opacity: 0.15 }, { opacity: 0.8 }, { opacity: 0.15 }]
          : [
              { transform: "translate(0, 0)", opacity: 0 },
              { opacity: 0.8, offset: 0.2 },
              { opacity: 0.8, offset: 0.75 },
              { transform: `translate(${(unit(i, 5) - 0.5) * 5}vw, ${drift}vh)`, opacity: 0 },
            ];
      return el.animate(frames, { duration: dur, delay: -unit(i, 7) * dur, iterations: Infinity, easing: "linear" });
    });
    return () => anims.forEach((a) => a?.cancel());
  }, [ambient]);
  if (reducedMotion()) return null;
  return (
    <div ref={box} data-stage-float style={{ ...FILL, overflow: "hidden" }}>
      {Array.from({ length: count }, (_, i) => {
        const size = 10 + unit(i, 1) * 12;
        return (
          <svg
            key={i}
            width={size}
            height={size}
            viewBox="-8 -8 16 16"
            style={{ position: "absolute", left: `${4 + unit(i, 2) * 92}%`, top: `${35 + unit(i, 4) * 60}%`, overflow: "visible", opacity: 0 }}
          >
            <OrnamentGlyph glyph={ambient.glyph} />
          </svg>
        );
      })}
    </div>
  );
}
